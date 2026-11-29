import { NextResponse } from 'next/server'
import { getAuth, logServerError, unauthorized } from '@/lib/api'
import { consumeRateLimit } from '@/lib/rate-limit'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

export const dynamic = 'force-dynamic'

const HOUR_MS = 60 * 60 * 1000

/**
 * Begin TOTP enrollment.
 *
 * Any unverified factor is removed first so retries do not accumulate dead
 * factors (Supabase allows several, and the security screen would show them
 * all). The secret is returned exactly once, to this response; it is never
 * logged and never persisted by the app.
 */
export async function POST() {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const limit = await consumeRateLimit(`mfa:enroll:${auth.user.id}`, 10, HOUR_MS)
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    )
  }

  const { data: listed } = await auth.supabase.auth.mfa.listFactors()
  for (const factor of listed?.all ?? []) {
    if (factor.status !== 'verified') {
      await auth.supabase.auth.mfa.unenroll({ factorId: factor.id })
    }
  }

  const { data, error } = await auth.supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'Authenticator app',
  })

  if (error) {
    if (/aal2 required/i.test(error.message)) {
      return NextResponse.json({ error: 'aal2_required' }, { status: 403 })
    }
    logServerError('mfa:enroll', error)
    return NextResponse.json({ error: 'mfa_not_enabled' }, { status: 503 })
  }

  await audit(SECURITY_EVENTS.authMfaEnrollStarted, {
    outcome: 'attempt',
    actor: auth.user.id,
    route: 'account/mfa/enroll',
  })

  return NextResponse.json(
    {
      factorId: data.id,
      secret: data.totp.secret,
      uri: data.totp.uri,
      qrCode: data.totp.qr_code,
    },
    { status: 201 }
  )
}
