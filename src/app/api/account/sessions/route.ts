import { NextResponse } from 'next/server'
import { getAuth, logServerError, unauthorized } from '@/lib/api'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

export const dynamic = 'force-dynamic'

/**
 * Sign out of every device. Revokes all refresh tokens for the account, which
 * is the only user-triggerable kill switch for a stolen session.
 */
export async function POST() {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const { error } = await auth.supabase.auth.signOut({ scope: 'global' })
  if (error) {
    logServerError('account:revoke-sessions', error)
    return NextResponse.json({ error: 'could_not_revoke' }, { status: 502 })
  }

  await audit(SECURITY_EVENTS.authSessionRevoked, {
    severity: 'critical',
    outcome: 'success',
    actor: auth.user.id,
    route: 'account/sessions',
  })

  return NextResponse.json({ ok: true })
}
