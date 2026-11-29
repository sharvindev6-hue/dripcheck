// Structured security logging and alerting.
//
// Rules this file enforces:
//   * one JSON object per line on stdout, so any log sink can parse it
//   * a controlled event vocabulary (see SECURITY_EVENTS) rather than free text
//   * no raw email, token, cookie, IP or request body ever leaves the process
//   * user ids are pseudonymised with a server-side salt, so logs correlate
//     behaviour without becoming a second copy of the user table
//   * high-severity events also go to SECURITY_ALERT_WEBHOOK, because a log
//     nobody watches is not detection
//
// This module is imported by middleware, so it must stay runtime-neutral: Web
// Crypto and fetch only, no node: imports.

export type Severity = 'info' | 'warn' | 'error' | 'critical'
export type Outcome = 'success' | 'failure' | 'denied' | 'attempt'

export const SECURITY_EVENTS = {
  authMagicLinkRequested: 'auth.magic_link.requested',
  authMagicLinkFailed: 'auth.magic_link.failed',
  authCallbackSuccess: 'auth.callback.success',
  authCallbackFailure: 'auth.callback.failure',
  authSignOut: 'auth.sign_out',
  authSessionRevoked: 'auth.sessions.revoked',
  authMfaEnrollStarted: 'auth.mfa.enroll_started',
  authMfaVerified: 'auth.mfa.verified',
  authMfaUnenrolled: 'auth.mfa.unenrolled',
  authMfaRequired: 'authz.mfa_required',
  authDenied: 'authz.denied',
  csrfDenied: 'authz.csrf_denied',
  hostRejected: 'authz.host_rejected',
  rateLimited: 'abuse.rate_limited',
  payloadRejected: 'abuse.payload_rejected',
  itemDeleted: 'data.item_deleted',
  accountExported: 'data.account_exported',
  accountDeleted: 'data.account_deleted',
  uploadAccepted: 'data.upload_accepted',
  uploadRejected: 'data.upload_rejected',
  serverError: 'ops.server_error',
  rateLimitStoreDown: 'ops.rate_limit_store_unavailable',
  securityAlert: 'security.alert',
  cspViolation: 'security.csp_violation',
} as const

export interface AuditFields {
  severity?: Severity
  outcome?: Outcome
  /** Stable principal id (user id or IP). Hashed before it is written. */
  actor?: string | null
  requestId?: string | null
  route?: string
  meta?: Record<string, unknown>
}

/** Keys that must never appear in a log line, even if a caller passes them. */
const FORBIDDEN_KEY =
  /(email|token|secret|password|cookie|authorization|api[_-]?key|body|payload|ip$|address|phone)/i
const ALLOWED_META_KEYS = new Set(['ip_hash', 'error_code', 'status', 'count', 'reason', 'signal'])

function safeMeta(meta: Record<string, unknown> | undefined): Record<string, string | number | boolean | null> {
  if (!meta) return {}
  const out: Record<string, string | number | boolean | null> = {}
  for (const [key, value] of Object.entries(meta)) {
    if (!ALLOWED_META_KEYS.has(key) && FORBIDDEN_KEY.test(key)) continue
    if (value === null || typeof value === 'boolean') out[key] = value
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    else if (typeof value === 'string') out[key] = value.slice(0, 200)
    if (Object.keys(out).length >= 12) break
  }
  return out
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Pseudonymise an id for correlation. A salt is read from the environment so a
 * log dump cannot be brute-forced back into user ids or small IPv4 ranges.
 */
export async function pseudonym(value: string | null | undefined): Promise<string | null> {
  if (!value) return null
  try {
    const salt = process.env.AUDIT_HASH_SALT || 'dripcheck-unsalted'
    return (await sha256Hex(`${salt}:${value}`)).slice(0, 24)
  } catch {
    return null
  }
}

const ALERT_EVENTS = new Set<string>([
  SECURITY_EVENTS.securityAlert,
  SECURITY_EVENTS.accountDeleted,
  SECURITY_EVENTS.authSessionRevoked,
])

const lastAlert = new Map<string, number>()
const ALERT_DEDUPE_MS = 60_000

function shouldAlert(event: string, severity: Severity, actorHash: string | null): boolean {
  if (severity !== 'critical' && !ALERT_EVENTS.has(event)) return false
  const key = `${event}:${actorHash ?? 'anon'}`
  const now = Date.now()
  const previous = lastAlert.get(key) ?? 0
  if (now - previous < ALERT_DEDUPE_MS) return false
  lastAlert.set(key, now)
  if (lastAlert.size > 500) {
    for (const [k, ts] of lastAlert) {
      if (now - ts > ALERT_DEDUPE_MS) lastAlert.delete(k)
    }
  }
  return true
}

async function sendAlert(line: Record<string, unknown>): Promise<void> {
  const url = process.env.SECURITY_ALERT_WEBHOOK
  if (!url || !/^https:\/\//i.test(url)) return
  const summary = `[${String(line.severity).toUpperCase()}] ${String(line.event)} route=${String(
    line.route ?? '-'
  )} actor=${String(line.actor_hash ?? 'anon')}`
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `text` is Slack-compatible; `content` is Discord-compatible.
      body: JSON.stringify({ text: summary, content: summary, event: line }),
      signal: AbortSignal.timeout(3_000),
    })
  } catch {
    // Alert transport failure must never break the request path.
  }
}

/** Emit one structured audit event. Never throws. */
export async function audit(event: string, fields: AuditFields = {}): Promise<void> {
  try {
    const severity: Severity = fields.severity ?? 'info'
    const actorHash = await pseudonym(fields.actor)
    const line: Record<string, unknown> = {
      ts: new Date().toISOString(),
      event,
      severity,
      ...(fields.outcome ? { outcome: fields.outcome } : {}),
      ...(fields.requestId ? { request_id: fields.requestId } : {}),
      ...(fields.route ? { route: fields.route.slice(0, 120) } : {}),
      actor_hash: actorHash,
      ...safeMeta(fields.meta),
    }
    console.log(JSON.stringify(line))
    if (shouldAlert(event, severity, actorHash)) await sendAlert(line)
  } catch {
    // Logging must never take down the request it is describing.
  }
}
