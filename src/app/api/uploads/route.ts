import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import {
  badRequest,
  forbidden,
  getAuth,
  logServerError,
  tooMany,
  unauthorized,
} from '@/lib/api'
import { readJsonBody } from '@/lib/http'
import { rateLimitPair } from '@/lib/rate-limit'
import { readUpload } from '@/lib/vision'
import { sanitizeImage } from '@/lib/images'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

/**
 * The only path a wardrobe photo takes into Storage.
 *
 * The browser used to upload straight to Supabase, which meant every phone
 * photo kept its EXIF block (camera, timestamp, GPS coordinates) and any
 * client-declared MIME type was trusted. Here the bytes are sniffed, decoded,
 * auto-oriented, capped at 1600px and re-encoded as WebP with no metadata
 * before a user-scoped storage write.
 */
export async function POST(req: NextRequest) {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const limit = await rateLimitPair(auth.user.id, 'uploads', 30, 300)
  if (!limit.ok) return tooMany(limit)

  // A multipart form is the only accepted shape; this also stops a JSON or
  // text/plain body from being interpreted as a form by a lenient parser.
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
    return badRequest('bad_content_type')
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return badRequest('bad_form')
  }

  const upload = await readUpload(form)
  if ('error' in upload) {
    await audit(SECURITY_EVENTS.uploadRejected, {
      severity: 'warn',
      outcome: 'denied',
      actor: auth.user.id,
      route: 'uploads',
      meta: { reason: upload.error, status: upload.status },
    })
    return NextResponse.json({ error: upload.error }, { status: upload.status })
  }

  const sanitized = await sanitizeImage(upload.buffer).catch(error => {
    logServerError('uploads:sanitize', error)
    return null
  })
  if (!sanitized) {
    return NextResponse.json({ error: 'unsupported_image' }, { status: 415 })
  }

  const path = `${auth.user.id}/${crypto.randomUUID()}.webp`
  const { error } = await auth.supabase.storage
    .from('wardrobe-items')
    .upload(path, sanitized.data, {
      contentType: sanitized.contentType,
      cacheControl: '3600',
      upsert: false,
    })

  if (error) {
    logServerError('uploads:storage', error)
    return NextResponse.json({ error: 'upload_failed' }, { status: 502 })
  }

  await audit(SECURITY_EVENTS.uploadAccepted, {
    outcome: 'success',
    actor: auth.user.id,
    route: 'uploads',
    meta: { count: sanitized.data.byteLength },
  })

  return NextResponse.json(
    {
      path,
      width: sanitized.width,
      height: sanitized.height,
      bytes: sanitized.data.byteLength,
    },
    { status: 201 }
  )
}

const deleteSchema = z.object({ path: z.string().trim().min(1).max(320) }).strict()

/**
 * Remove one of the caller's own objects.
 *
 * This replaces the browser-side cleanup after a failed save. The path must
 * live under the caller's folder, so a stolen session cannot delete another
 * account's photo by guessing a path.
 */
export async function DELETE(req: NextRequest) {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const body = await readJsonBody(req, 4096)
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status })
  }

  const parsed = deleteSchema.safeParse(body.data)
  if (!parsed.success) return badRequest('bad_path')

  const { path } = parsed.data
  if (!path.startsWith(`${auth.user.id}/`) || path.includes('..')) {
    return forbidden('bad_path')
  }

  const { error } = await auth.supabase.storage.from('wardrobe-items').remove([path])
  if (error) {
    logServerError('uploads:delete', error)
    return NextResponse.json({ error: 'delete_failed' }, { status: 502 })
  }

  return NextResponse.json({ ok: true })
}
