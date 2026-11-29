import { NextResponse, type NextRequest } from 'next/server'
import { SECURITY_EVENTS, audit } from '@/lib/audit'
import { recordSecuritySignal } from '@/lib/rate-limit'
import { clientIp } from '@/lib/requestOrigin'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_REPORT_BYTES = 16 * 1024

/**
 * CSP violation sink. Both the legacy `report-uri` format and the Reporting
 * API envelope are accepted. The body is untrusted: only a short directive
 * name is retained, never the document URL or blocked URI (they can contain
 * tokens or user content).
 */
export async function POST(req: NextRequest) {
  const declared = Number(req.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > MAX_REPORT_BYTES) {
    return new NextResponse(null, { status: 413 })
  }

  let text = ''
  try {
    text = await req.text()
  } catch {
    return new NextResponse(null, { status: 400 })
  }
  if (text.length > MAX_REPORT_BYTES) return new NextResponse(null, { status: 413 })

  let directive = 'unknown'
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const report = (parsed['csp-report'] ?? parsed.body ?? parsed) as Record<string, unknown>
    const value =
      report['violated-directive'] ?? report['effective-directive'] ?? report['effectiveDirective']
    directive = String(value ?? 'unknown').slice(0, 80)
  } catch {
    // A malformed report is still worth counting; content is discarded.
  }

  const actor = clientIp(req)
  await audit(SECURITY_EVENTS.cspViolation, {
    severity: 'warn',
    actor,
    route: 'csp-report',
    meta: { reason: directive },
  })
  await recordSecuritySignal('csp_violation', actor, { route: 'csp' })

  return new NextResponse(null, {
    status: 204,
    headers: { 'Cache-Control': 'no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' },
  })
}
