import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { badRequest, getAuth, logServerError, serverError, unauthorized } from '@/lib/api'
import { readJsonBody } from '@/lib/http'
import { rateLimitPair } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const BUCKET = 'wardrobe-items'
const bodySchema = z
  .object({
    paths: z.array(z.string().trim().min(1).max(320)).min(1).max(100),
  })
  .strict()

/**
 * Signed URLs for private wardrobe photos.
 *
 * The browser used to sign these itself with the Supabase client. It now has
 * no Supabase client at all: signatures are minted here with the session
 * cookie, so the session token never has to be readable by JavaScript and a
 * caller can only sign objects inside its own folder.
 */
export async function POST(req: NextRequest) {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const limit = await rateLimitPair(auth.user.id, 'images:sign', 120, 2000)
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    )
  }

  const body = await readJsonBody(req, 8 * 1024)
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status })
  }

  const parsed = bodySchema.safeParse(body.data)
  if (!parsed.success) return badRequest('bad_paths')

  const prefix = `${auth.user.id}/`
  const paths = [...new Set(parsed.data.paths)]
  if (paths.some(path => !path.startsWith(prefix) || path.includes('..'))) {
    return badRequest('bad_paths')
  }

  const { data, error } = await auth.supabase.storage.from(BUCKET).createSignedUrls(paths, 3600)
  if (error) {
    logServerError('images:sign', error)
    return serverError('could_not_sign')
  }

  const urls: Record<string, string> = {}
  for (const row of data ?? []) {
    if (row.path && row.signedUrl) urls[row.path] = row.signedUrl
  }

  return NextResponse.json({ urls })
}
