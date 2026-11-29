import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase-server'
import { readJsonBody } from '@/lib/http'
import { clientIp, requestOrigin } from '@/lib/requestOrigin'
import { consumeRateLimit } from '@/lib/rate-limit'
import { recordSecuritySignal } from '@/lib/rate-limit'
import { SECURITY_EVENTS, audit, pseudonym } from '@/lib/audit'
import { safeNextPath } from '@/lib/redirect'
import { logServerError } from '@/lib/api'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const bodySchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    next: z.string().max(512).optional(),
  })
  .strict()

const WINDOW_MS = 10 * 60_000
const IP_LIMIT = 10
const EMAIL_LIMIT = 3

/**
 * Server-side magic-link request.
 *
 * Sending the OTP used to happen from the browser, which meant the only limit
 * was Supabase's own per-IP throttle and there was no audit trail. Doing it
 * here gives the app a shared per-IP and per-address budget, a pseudonymised
 * audit event, and a single place to add a CAPTCHA later.
 *
 * The response is always the same, whether or not the address exists, so this
 * endpoint cannot be used to enumerate accounts.
 */
export async function POST(req: NextRequest) {
  const ip = clientIp(req) ?? 'unknown'

  const ipLimit = await consumeRateLimit(`auth:magic:ip:${ip}`, IP_LIMIT, WINDOW_MS)
  if (!ipLimit.ok) {
    await recordSecuritySignal('rate_limited', ip, { route: 'auth:magic' })
    await audit(SECURITY_EVENTS.rateLimited, {
      severity: 'warn',
      outcome: 'denied',
      actor: ip,
      route: 'auth/magic-link',
      meta: { count: IP_LIMIT },
    })
    return NextResponse.json(
      { error: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSeconds) } }
    )
  }

  const body = await readJsonBody(req, 4096)
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status })
  }

  const parsed = bodySchema.safeParse(body.data)
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_email' }, { status: 400 })
  }

  const emailKey = await pseudonym(parsed.data.email)
  const emailLimit = await consumeRateLimit(
    `auth:magic:email:${emailKey ?? 'unknown'}`,
    EMAIL_LIMIT,
    WINDOW_MS
  )
  if (!emailLimit.ok) {
    await audit(SECURITY_EVENTS.rateLimited, {
      severity: 'warn',
      outcome: 'denied',
      actor: ip,
      route: 'auth/magic-link',
      meta: { count: EMAIL_LIMIT, reason: 'email' },
    })
    // Same generic body: a different response would confirm the address is
    // being throttled, which is itself a signal.
    return NextResponse.json({ ok: true })
  }

  const next = safeNextPath(parsed.data.next)
  const redirectTo = `${requestOrigin(req)}/auth/callback?next=${encodeURIComponent(next)}`

  try {
    const supabase = await createClient()
    const { error } = await supabase.auth.signInWithOtp({
      email: parsed.data.email,
      options: { emailRedirectTo: redirectTo, shouldCreateUser: true },
    })
    if (error) {
      await audit(SECURITY_EVENTS.authMagicLinkFailed, {
        severity: 'warn',
        outcome: 'failure',
        actor: ip,
        route: 'auth/magic-link',
        meta: { error_code: error.status?.toString() ?? 'unknown' },
      })
      await recordSecuritySignal('auth_failure', ip, { route: 'auth.magic' })
      // Do not surface provider detail (e.g. "email rate limit exceeded")
      // to the caller.
      return NextResponse.json({ ok: true })
    }
  } catch (error) {
    logServerError('auth:magic-link', error)
    return NextResponse.json({ ok: true })
  }

  await audit(SECURITY_EVENTS.authMagicLinkRequested, {
    outcome: 'attempt',
    actor: ip,
    route: 'auth/magic-link',
  })
  return NextResponse.json({ ok: true })
}
