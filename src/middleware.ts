import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getPublicEnv, hasPublicEnv } from '@/lib/env'
import { isTrustedHost, requestOrigin } from '@/lib/requestOrigin'
import { safeNextPath } from '@/lib/redirect'
import { requiresStepUp } from '@/lib/mfa'
import { buildCsp, buildReportOnlyCsp, CSP_REPORT_PATH, newNonce, supabaseOriginFrom } from '@/lib/csp'
import { SECURITY_EVENTS, audit } from '@/lib/audit'

const PUBLIC_PAGES = new Set(['/login', '/privacy'])
const PUBLIC_PATH_PREFIXES = ['/.well-known']
const PUBLIC_API_PREFIXES = ['/api/auth', '/api/health', '/api/csp-report']
const AUTH_CALLBACK = '/auth/callback'
const MFA_PATH = '/mfa'
// These routes must stay reachable at aal1, otherwise the user could never
// satisfy the step-up or cancel an unused factor.
const MFA_API_PREFIXES = ['/api/account/mfa']

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// Cheap upper bound applied before anything is buffered. Route handlers still
// enforce the exact byte limit after parsing (see `readJsonBody`).
const JSON_BODY_LIMIT = 32 * 1024
const UPLOAD_BODY_LIMIT = 6 * 1024 * 1024
const UPLOAD_ROUTES = new Set(['/api/vision', '/api/extract', '/api/cutout', '/api/uploads'])

// Auth cookies are only marked Secure on a real deployment. Local development
// runs over http, where a Secure cookie would never be stored.
const SECURE_COOKIES = process.env.NODE_ENV === 'production'
const IS_DEV = process.env.NODE_ENV !== 'production'
const SUPABASE_ORIGIN = supabaseOriginFrom(process.env.NEXT_PUBLIC_SUPABASE_URL)

function isPublic(pathname: string): boolean {
  if (PUBLIC_PAGES.has(pathname)) return true
  if (pathname === AUTH_CALLBACK || pathname.startsWith(`${AUTH_CALLBACK}/`)) return true
  if (PUBLIC_PATH_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return true
  }
  return PUBLIC_API_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

/**
 * Personal responses must never be cached by a proxy or indexed. Applied to
 * every response that leaves the app, including redirects and denials.
 */
function privatize(response: NextResponse, pathname: string): NextResponse {
  response.headers.set('X-Robots-Tag', 'noindex, nofollow')
  if (pathname.startsWith('/api')) {
    response.headers.set('Cache-Control', 'no-store, max-age=0')
    response.headers.set('Vary', 'Cookie')
  }
  return response
}

function deny(code: string, status: number): NextResponse {
  const response = NextResponse.json({ error: code }, { status })
  response.headers.set('Cache-Control', 'no-store, max-age=0')
  response.headers.set('Vary', 'Cookie')
  response.headers.set('X-Robots-Tag', 'noindex, nofollow')
  return response
}

/**
 * Guards every state-changing request before auth or body parsing.
 *
 * - Origin must match unless the client did not send one (curl, server jobs).
 * - Sec-Fetch-Site is sent by browsers and cannot be forged by page script, so
 *   a cross-site (or sibling-subdomain) mutation is refused outright.
 * - Obvious oversized bodies are rejected before they are read.
 * - Upload routes must declare a length: a chunked request has no
 *   Content-Length, which used to let a caller stream past the cap and make
 *   `formData()` buffer it whole.
 */
function mutationGuard(request: NextRequest, pathname: string): NextResponse | null {
  if (!pathname.startsWith('/api') || !MUTATION_METHODS.has(request.method)) return null

  const origin = request.headers.get('origin')
  if (origin && origin !== requestOrigin(request)) {
    void audit(SECURITY_EVENTS.csrfDenied, {
      severity: 'warn',
      outcome: 'denied',
      route: pathname,
      meta: { reason: 'bad_origin' },
    })
    return deny('bad_origin', 403)
  }

  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') {
    void audit(SECURITY_EVENTS.csrfDenied, {
      severity: 'warn',
      outcome: 'denied',
      route: pathname,
      meta: { reason: 'cross_site_request' },
    })
    return deny('cross_site_request', 403)
  }

  const isUpload = UPLOAD_ROUTES.has(pathname)
  const declaredHeader = request.headers.get('content-length')
  // An absent or empty Content-Length means the body is chunked. Upload routes
  // must declare a length so they cannot sidestep the cap below.
  if (isUpload && (declaredHeader === null || declaredHeader.trim() === '')) {
    return deny('length_required', 411)
  }
  const declared = Number(declaredHeader)
  if (isUpload && !Number.isFinite(declared)) {
    return deny('length_required', 411)
  }
  const limit = isUpload ? UPLOAD_BODY_LIMIT : JSON_BODY_LIMIT
  if (Number.isFinite(declared) && declared > limit) {
    void audit(SECURITY_EVENTS.payloadRejected, {
      severity: 'warn',
      outcome: 'denied',
      route: pathname,
      meta: { status: 413, reason: 'declared_length' },
    })
    return deny('payload_too_large', 413)
  }

  return null
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const requestId = crypto.randomUUID()
  const nonce = newNonce()

  // The nonce is placed on the request headers so Next.js stamps it onto the
  // framework's own script tags; the matching policy goes on the response.
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('x-request-id', requestId)
  requestHeaders.set(
    'content-security-policy',
    buildCsp({ nonce, dev: IS_DEV, supabaseOrigin: SUPABASE_ORIGIN })
  )

  const responseCsp = buildCsp({ nonce, dev: IS_DEV, supabaseOrigin: SUPABASE_ORIGIN })
  const reportOnlyCsp = buildReportOnlyCsp({ nonce, dev: IS_DEV, supabaseOrigin: SUPABASE_ORIGIN })

  const finish = (response: NextResponse): NextResponse => {
    response.headers.set('Content-Security-Policy', responseCsp)
    response.headers.set('Content-Security-Policy-Report-Only', reportOnlyCsp)
    response.headers.set(
      'Reporting-Endpoints',
      `csp-endpoint="${new URL(CSP_REPORT_PATH, requestOrigin(request)).toString()}"`
    )
    response.headers.set('X-Request-Id', requestId)
    return privatize(response, pathname)
  }

  // Host-header poisoning: once PUBLIC_ORIGIN or ALLOWED_HOSTS is configured,
  // a request for an unknown name never reaches auth, redirects or a cache.
  if (!isTrustedHost(request)) {
    void audit(SECURITY_EVENTS.hostRejected, {
      severity: 'warn',
      outcome: 'denied',
      requestId,
      route: pathname,
      meta: { reason: 'untrusted_host' },
    })
    return finish(deny('misdirected_request', 421))
  }

  const blocked = mutationGuard(request, pathname)
  if (blocked) return finish(blocked)

  // Without Supabase config there is no session to inspect. Let the app show
  // its setup notice instead of 500-ing on every request.
  if (!hasPublicEnv()) {
    return finish(NextResponse.next({ request: { headers: requestHeaders } }))
  }

  const env = getPublicEnv()
  let response = NextResponse.next({ request: { headers: requestHeaders } })

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookieOptions: {
        path: '/',
        sameSite: 'lax',
        httpOnly: true,
        secure: SECURE_COOKIES,
      },
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request: { headers: requestHeaders } })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Refresh an expired session. This is the only place cookies are written
  // outside route handlers.
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (isPublic(pathname)) {
    if (user && pathname === '/login') {
      return finish(NextResponse.redirect(new URL('/', requestOrigin(request))))
    }
    return finish(response)
  }

  if (!user) {
    if (pathname.startsWith('/api')) {
      void audit(SECURITY_EVENTS.authDenied, {
        severity: 'warn',
        outcome: 'denied',
        requestId,
        route: pathname,
        meta: { status: 401 },
      })
      return finish(deny('unauthorized', 401))
    }
    const login = new URL('/login', requestOrigin(request))
    login.searchParams.set('next', safeNextPath(`${pathname}${request.nextUrl.search}`))
    return finish(NextResponse.redirect(login))
  }

  // A verified TOTP factor means this account needs its second factor before
  // any app data is served. The session is AAL1 after the magic link; only
  // `/mfa` and its own API may be reached until the code is verified.
  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (requiresStepUp(assurance)) {
    if (pathname.startsWith('/api')) {
      if (!MFA_API_PREFIXES.some(prefix => pathname.startsWith(prefix))) {
        void audit(SECURITY_EVENTS.authMfaRequired, {
          severity: 'warn',
          outcome: 'denied',
          requestId,
          route: pathname,
          meta: { status: 401 },
        })
        return finish(deny('mfa_required', 401))
      }
    } else if (pathname !== MFA_PATH) {
      const stepUp = new URL(MFA_PATH, requestOrigin(request))
      stepUp.searchParams.set('next', safeNextPath(`${pathname}${request.nextUrl.search}`))
      return finish(NextResponse.redirect(stepUp))
    }
  }

  return finish(response)
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2?|ttf|otf|ico)$).*)',
  ],
}
