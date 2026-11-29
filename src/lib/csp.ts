// Content-Security-Policy construction.
//
// A nonce must be unpredictable and different on every response, which is why
// this lives in middleware instead of `next.config.mjs` (static headers cannot
// carry a per-response value). Next.js reads the CSP header from the request
// and stamps the same nonce onto the scripts it emits, so `script-src` can drop
// `'unsafe-inline'` entirely.
//
// `style-src` keeps `'unsafe-inline'` on purpose: next/font and React both emit
// style attributes, and a style injection cannot execute script. Everything
// else is locked to the app origin.

const SUPABASE_HOSTS = ['https://*.supabase.co', 'wss://*.supabase.co']

export const CSP_REPORT_PATH = '/api/csp-report'

export interface CspOptions {
  nonce: string
  dev: boolean
  supabaseOrigin?: string
  reportOnly?: boolean
}

export function buildCsp({ nonce, dev, supabaseOrigin = '' }: CspOptions): string {
  const connect = [...SUPABASE_HOSTS, ...(supabaseOrigin ? [supabaseOrigin] : [])]
  const img = [
    "'self'",
    'data:',
    'blob:',
    'https://*.supabase.co',
    'https://images.unsplash.com',
    ...(supabaseOrigin ? [supabaseOrigin] : []),
  ]

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "form-action 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${[...new Set(img)].join(' ')}`,
    "font-src 'self' data:",
    `connect-src ${[...new Set(connect)].join(' ')}`,
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    `report-uri ${CSP_REPORT_PATH}`,
    'report-to csp-endpoint',
  ].join('; ')
}

/**
 * Report-only companion used during rollout. It mirrors the enforced policy
 * and adds Trusted Types reporting without breaking the two SVG renderers that
 * still use `dangerouslySetInnerHTML` (their input is fixed markup, not text).
 */
export function buildReportOnlyCsp({ nonce, dev, supabaseOrigin = '' }: CspOptions): string {
  // Trusted Types is advertised in report-only mode: the two SVG renderers use
  // `dangerouslySetInnerHTML` with fixed markup, which would throw under an
  // enforced policy. Reports tell us when (and whether) it can be turned on.
  return (
    buildCsp({ nonce, dev, supabaseOrigin }) +
    "; require-trusted-types-for 'script'; trusted-types 'none'"
  )
}

/** A fresh 128-bit nonce, base64-free so it is safe inside a header. */
export function newNonce(): string {
  return crypto.randomUUID().replace(/-/g, '')
}

export function supabaseOriginFrom(url: string | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}
