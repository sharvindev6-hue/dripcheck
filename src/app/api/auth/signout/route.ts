import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { logServerError } from '@/lib/api'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

export const dynamic = 'force-dynamic'

export async function POST() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    const { error } = await supabase.auth.signOut()
    if (error) logServerError('auth:signout', error)
    else {
      await audit(SECURITY_EVENTS.authSignOut, {
        outcome: 'success',
        actor: user?.id ?? null,
        route: 'auth/signout',
      })
    }
  } catch (error) {
    // A deployment without Supabase has no server session to clear. The
    // browser fallback still clears local cookies.
    logServerError('auth:signout-config', error)
  }

  return NextResponse.json({ ok: true })
}
