// Rate limiting with a shared, atomic store.
//
// The previous version kept a Map in module scope. On serverless every warm
// instance had its own copy, so the real quota was `limit × instances` and a
// parallel client could ignore it. This version consumes a window through a
// Postgres function (see supabase/migrations/0003_security_program.sql) using
// the service-role client, which makes the counter atomic across instances.
//
// When the shared store is unavailable (no service key, local dev, database
// problem) it degrades to the in-process map rather than failing open or
// blocking requests, and reports that degradation once per process.

import { createAdminClient } from './supabase-server'
import { SECURITY_EVENTS, audit } from './audit'

export interface RateLimitResult {
  ok: boolean
  remaining: number
  resetAt: number
  retryAfterSeconds: number
}

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()
const MAX_TRACKED_KEYS = 5_000

function prune(now: number) {
  if (buckets.size < MAX_TRACKED_KEYS) return
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
  }
}

function memoryConsume(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now()
  prune(now)
  const existing = buckets.get(key)
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowMs
    buckets.set(key, { count: 1, resetAt })
    return { ok: true, remaining: Math.max(0, limit - 1), resetAt, retryAfterSeconds: Math.ceil(windowMs / 1000) }
  }
  existing.count += 1
  return {
    ok: existing.count <= limit,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  }
}

let storeDownReported = false

interface SharedCount {
  count: number
  resetAt: number
}

async function sharedConsume(
  key: string,
  limit: number,
  windowMs: number
): Promise<SharedCount | null> {
  let admin
  try {
    admin = createAdminClient()
  } catch {
    return null
  }
  if (!admin) return null

  try {
    const { data, error } = await admin.rpc('consume_rate_limit', {
      p_key: key.slice(0, 240),
      p_limit: limit,
      p_window_ms: windowMs,
    })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    const count = Number(row?.count)
    const resetAt = Number(row?.reset_at)
    if (!Number.isFinite(count) || !Number.isFinite(resetAt)) return null
    return { count, resetAt }
  } catch {
    if (!storeDownReported) {
      storeDownReported = true
      void audit(SECURITY_EVENTS.rateLimitStoreDown, {
        severity: 'error',
        route: 'rate-limit',
        meta: { reason: 'rpc_failed' },
      })
    }
    return null
  }
}

function toResult({ count, resetAt }: SharedCount, limit: number): RateLimitResult {
  const now = Date.now()
  return {
    ok: count <= limit,
    remaining: Math.max(0, limit - count),
    resetAt,
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
  }
}

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * 60 * 1000

/** Count one hit against `key`. Shared across instances when configured. */
export async function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const shared = await sharedConsume(key, limit, windowMs)
  if (shared) return toResult(shared, limit)
  return memoryConsume(key, limit, windowMs)
}

/** Two windows at once, e.g. 20/minute plus 200/day. */
const AI_ROUTES = new Set(['chat', 'stylist', 'vision', 'extract', 'cutout'])
const AI_DAY_LIMIT = 300

export async function rateLimitPair(
  userId: string,
  route: string,
  perMinute: number,
  perDay: number
): Promise<RateLimitResult> {
  // One account must not be able to spend the model budget across five
  // different endpoints that each have their own generous per-route quota.
  if (AI_ROUTES.has(route)) {
    const budget = await consumeRateLimit(`ai:day:${userId}`, AI_DAY_LIMIT, DAY_MS)
    if (!budget.ok) return budget
  }

  const minuteKey = `${route}:m:${userId}`
  const dayKey = `${route}:d:${userId}`

  const minute = await consumeRateLimit(minuteKey, perMinute, MINUTE_MS)
  if (!minute.ok) return minute

  const day = await consumeRateLimit(dayKey, perDay, DAY_MS)
  if (!day.ok) return day

  return minute
}

/**
 * Global AI budget per user across every model-backed route. Per-route limits
 * alone let one account spend the operator's key on five different endpoints;
 * this caps the total.
 */
export async function enforceAiBudget(userId: string): Promise<RateLimitResult> {
  return consumeRateLimit(`ai:day:${userId}`, AI_DAY_LIMIT, DAY_MS)
}

/** Signal counters used by detection.ts; exported for tests and reuse. */
export const SIGNAL_WINDOWS = {
  auth_failure: { limit: 10, windowMs: 10 * MINUTE_MS },
  authz_denied: { limit: 25, windowMs: 5 * MINUTE_MS },
  rate_limited: { limit: 15, windowMs: 5 * MINUTE_MS },
  bulk_delete: { limit: 20, windowMs: 10 * MINUTE_MS },
  csp_violation: { limit: 30, windowMs: 10 * MINUTE_MS },
  server_error: { limit: 10, windowMs: 5 * MINUTE_MS },
} as const

export type SecuritySignal = keyof typeof SIGNAL_WINDOWS

/**
 * Count a security-relevant signal for one principal and raise an alert when
 * the threshold is crossed. This is the whole detection layer: no SIEM, but
 * the six patterns in the audit that actually precede account takeover.
 */
export async function recordSecuritySignal(
  signal: SecuritySignal,
  actor: string | null,
  meta: Record<string, unknown> = {}
): Promise<void> {
  const window = SIGNAL_WINDOWS[signal]
  const result = await consumeRateLimit(`signal:${signal}:${actor ?? 'anon'}`, window.limit, window.windowMs)
  if (result.ok) return
  await audit(SECURITY_EVENTS.securityAlert, {
    severity: 'critical',
    actor,
    route: `signal:${signal}`,
    meta: { signal, count: window.limit, ...meta },
  })
}
