import { NextResponse, type NextRequest } from 'next/server'
import { badRequest, getAuth, logServerError, notFound, serverError, unauthorized } from '@/lib/api'
import { uuidSchema } from '@/lib/schemas'
import { createAdminClient } from '@/lib/supabase-server'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

export const dynamic = 'force-dynamic'

/**
 * Factor status for the security screen.
 *
 * Only metadata is returned: the shared secret and the otpauth URI exist only
 * in the enroll response, so a stolen session cannot read an existing seed.
 */
export async function GET() {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const [{ data: factors, error }, { data: assurance }] = await Promise.all([
    auth.supabase.auth.mfa.listFactors(),
    auth.supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
  ])

  if (error) {
    logServerError('mfa:list', error)
    return serverError('could_not_load')
  }

  return NextResponse.json({
    factors: (factors?.totp ?? []).map(factor => ({
      id: factor.id,
      friendly_name: factor.friendly_name ?? null,
      status: factor.status,
      created_at: factor.created_at,
    })),
    assurance: {
      currentLevel: assurance?.currentLevel ?? null,
      nextLevel: assurance?.nextLevel ?? null,
    },
  })
}

/** Remove a factor the caller owns. Ownership is checked before unenrolling. */
export async function DELETE(req: NextRequest) {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const factorId = req.nextUrl.searchParams.get('factorId') ?? ''
  if (!uuidSchema.safeParse(factorId).success) return badRequest('bad_factor')

  const { data: factors, error: listError } = await auth.supabase.auth.mfa.listFactors()
  if (listError) {
    logServerError('mfa:list-for-delete', listError)
    return serverError('could_not_remove')
  }
  const factor = (factors?.all ?? []).find(row => row.id === factorId)
  if (!factor) return notFound('factor_not_found')

  // A stolen magic-link session must not be able to strip the second factor.
  // Cancelling an unverified enrollment stays possible at AAL1; removing a
  // verified factor requires the same second factor it protects.
  if (factor.status === 'verified') {
    const { data: assurance } = await auth.supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    if (assurance?.currentLevel !== 'aal2') {
      return NextResponse.json({ error: 'aal2_required' }, { status: 403 })
    }
  }

  const result = await auth.supabase.auth.mfa.unenroll({ factorId })
  let failure = result.error
  let usedAdminFallback = false

  // GoTrue on this project fails to remove a verified factor with "Database
  // error locking recovery code set" and never releases the lock (five retries
  // over five seconds). The owner has already proven AAL2 above, so the admin
  // API is the same deletion with the same authorization, minus the bug.
  if (failure && factor.status === 'verified') {
    const admin = createAdminClient()
    if (admin) {
      const { error: adminError } = await admin.auth.admin.mfa.deleteFactor({
        userId: auth.user.id,
        id: factorId,
      })
      if (adminError) {
        logServerError('mfa:unenroll-admin', adminError)
      } else {
        failure = null
        usedAdminFallback = true
      }
    }
  }

  if (failure && /aal2 required/i.test(failure.message)) {
    return NextResponse.json({ error: 'aal2_required' }, { status: 403 })
  }
  if (failure) {
    logServerError('mfa:unenroll', failure)
    return serverError('could_not_remove')
  }

  await audit(SECURITY_EVENTS.authMfaUnenrolled, {
    severity: 'warn',
    outcome: 'success',
    actor: auth.user.id,
    route: 'account/mfa',
    ...(usedAdminFallback ? { meta: { reason: 'goTrue_lock_fallback' } } : {}),
  })

  return NextResponse.json({ ok: true })
}
