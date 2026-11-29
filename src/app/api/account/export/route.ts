import { NextResponse } from 'next/server'
import { getAuth, logServerError, serverError, unauthorized } from '@/lib/api'
import { consumeRateLimit } from '@/lib/rate-limit'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const EXPORT_LIMIT = 5
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Data export (GDPR Art. 15/20). Returns the account's own rows as one JSON
 * document. Image bytes are not inlined: the export lists the storage paths and
 * the app can sign them separately. No other user's data is reachable because
 * every query is scoped by the session id.
 */
export async function GET() {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const limit = await consumeRateLimit(`account:export:${auth.user.id}`, EXPORT_LIMIT, DAY_MS)
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    )
  }

  const [profile, items, outfits] = await Promise.all([
    auth.supabase.from('users').select('*').eq('id', auth.user.id).maybeSingle(),
    auth.supabase.from('items').select('*').eq('user_id', auth.user.id),
    auth.supabase.from('outfits').select('*').eq('user_id', auth.user.id),
  ])

  const failure = profile.error ?? items.error ?? outfits.error
  if (failure) {
    logServerError('account:export', failure)
    return serverError('could_not_export')
  }

  await audit(SECURITY_EVENTS.accountExported, {
    outcome: 'success',
    actor: auth.user.id,
    route: 'account/export',
    meta: {
      count: (items.data?.length ?? 0) + (outfits.data?.length ?? 0),
    },
  })

  const document = {
    format: 'dripcheck.export.v1',
    exported_at: new Date().toISOString(),
    account: { id: auth.user.id, email: auth.user.email ?? null },
    profile: profile.data ?? null,
    items: items.data ?? [],
    outfits: outfits.data ?? [],
    notes: {
      photos:
        'Wardrobe photos are stored privately under your user id. Storage paths in items.image_path identify them.',
    },
  }

  return new NextResponse(JSON.stringify(document, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="dripcheck-export-${new Date()
        .toISOString()
        .slice(0, 10)}.json"`,
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
