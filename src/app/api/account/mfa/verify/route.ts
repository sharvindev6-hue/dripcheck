import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { badRequest, getAuth, logServerError, unauthorized } from '@/lib/api'
import { readJsonBody } from '@/lib/http'
import { consumeRateLimit } from '@/lib/rate-limit'
import { isValidTotpCode, normalizeTotpCode } from '@/lib/mfa'
import { uuidSchema } from '@/lib/schemas'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

export const dynamic = 'force-dynamic'

const bodySchema = z
  .object({
    factorId: uuidSchema,
    code: z.string().trim().min(6).max(12),
  })
  .strict()

const FIVE_MINUTES_MS = 5 * 60 * 1000

/**
 * Verify a TOTP code and promote this session to aal2.
 *
 * Six digits is a small space, so the attempt is rate-limited per account
 * (shared across instances) and every failure is audited. On success the
 * Supabase client writes the refreshed session cookies through the route
 * handler, which is why this must run on the server rather than in the page.
 */
export async function POST(req: NextRequest) {
  const auth = await getAuth()
  if (!auth) return unauthorized()

  const limit = await consumeRateLimit(`mfa:verify:${auth.user.id}`, 10, FIVE_MINUTES_MS)
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    )
  }

  const body = await readJsonBody(req, 4 * 1024)
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status })
  }

  const parsed = bodySchema.safeParse(body.data)
  if (!parsed.success) return badRequest('invalid_code')

  const code = normalizeTotpCode(parsed.data.code)
  if (!isValidTotpCode(code)) return badRequest('invalid_code')

  const challenge = await auth.supabase.auth.mfa.challenge({ factorId: parsed.data.factorId })
  if (challenge.error) {
    logServerError('mfa:challenge', challenge.error)
    return badRequest('challenge_failed')
  }

  const { error } = await auth.supabase.auth.mfa.verify({
    factorId: parsed.data.factorId,
    challengeId: challenge.data.id,
    code,
  })

  if (error) {
    await audit(SECURITY_EVENTS.authMfaVerified, {
      severity: 'warn',
      outcome: 'failure',
      actor: auth.user.id,
      route: 'account/mfa/verify',
      meta: { reason: 'invalid_code' },
    })
    return NextResponse.json({ error: 'invalid_code' }, { status: 400 })
  }

  await audit(SECURITY_EVENTS.authMfaVerified, {
    outcome: 'success',
    actor: auth.user.id,
    route: 'account/mfa/verify',
  })

  return NextResponse.json({ ok: true })
}
