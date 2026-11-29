import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getAuth, logServerError, serverError, unauthorized } from '@/lib/api'
import { readJsonBody } from '@/lib/http'
import { createAdminClient } from '@/lib/supabase-server'
import { consumeRateLimit } from '@/lib/rate-limit'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const bodySchema = z
  .object({
    confirm: z.literal('DELETE'),
    email: z.string().trim().toLowerCase().email().max(254),
  })
  .strict()

const BUCKET = 'wardrobe-items'

/** Remove every object under the owner's folder, not just the first page. */
async function purgeStorage(admin: NonNullable<ReturnType<typeof createAdminClient>>, userId: string) {
  for (let page = 0; page < 20; page += 1) {
    const { data, error } = await admin.storage.from(BUCKET).list(userId, {
      limit: 100,
      offset: page * 100,
    })
    if (error) throw error
    const names = (data ?? []).map(object => object.name).filter(Boolean)
    if (names.length === 0) return
    const { error: removeError } = await admin.storage
      .from(BUCKET)
      .remove(names.map(name => `${userId}/${name}`))
    if (removeError) throw removeError
    if (names.length < 100) return
  }
}

/**
 * Account deletion (GDPR Art. 17).
 *
 * Requires the typed email in addition to the session and the Origin check, so
 * a stolen session cannot delete an account with a single call. The service
 * role is required because deleting the auth user (which cascades to items and
 * outfits) is an admin operation; without it the endpoint refuses rather than
 * leaving a half-deleted account.
 */
export async function DELETE(req: NextRequest) {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const limit = await consumeRateLimit(`account:delete:${auth.user.id}`, 3, 24 * 60 * 60 * 1000)
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    )
  }

  const body = await readJsonBody(req, 4096)
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status })
  }

  const parsed = bodySchema.safeParse(body.data)
  if (!parsed.success) {
    return NextResponse.json({ error: 'confirmation_required' }, { status: 400 })
  }

  if (parsed.data.email !== (auth.user.email ?? '').toLowerCase()) {
    return NextResponse.json({ error: 'email_mismatch' }, { status: 403 })
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json({ error: 'deletion_unavailable' }, { status: 503 })
  }

  try {
    await purgeStorage(admin, auth.user.id)
  } catch (error) {
    logServerError('account:delete-storage', error)
    return serverError('could_not_delete')
  }

  const { error } = await admin.auth.admin.deleteUser(auth.user.id)
  if (error) {
    logServerError('account:delete-user', error)
    return serverError('could_not_delete')
  }

  // Best effort: invalidate refresh tokens. The auth user is already gone, so a
  // failure here does not resurrect anything.
  await auth.supabase.auth.signOut({ scope: 'global' }).catch(() => undefined)

  await audit(SECURITY_EVENTS.accountDeleted, {
    severity: 'critical',
    outcome: 'success',
    actor: auth.user.id,
    route: 'account',
  })

  return NextResponse.json({ ok: true })
}
