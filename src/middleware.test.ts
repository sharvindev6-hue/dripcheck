import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({
  configured: true,
  trustedHost: true,
  origin: 'https://example.com',
  user: null as { id: string } | null,
  assurance: null as { currentLevel: string | null; nextLevel: string | null } | null,
}))

vi.mock('@/lib/env', () => ({
  hasPublicEnv: () => state.configured,
  getPublicEnv: () => ({
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'a'.repeat(32),
  }),
}))

vi.mock('@/lib/requestOrigin', () => ({
  isTrustedHost: () => state.trustedHost,
  requestOrigin: () => state.origin,
}))

vi.mock('@/lib/audit', () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  SECURITY_EVENTS: {
    authDenied: 'authz.denied',
    authMfaRequired: 'authz.mfa_required',
    csrfDenied: 'authz.csrf_denied',
    hostRejected: 'authz.host_rejected',
    payloadRejected: 'abuse.payload_rejected',
  },
}))

vi.mock('@/lib/csp', () => ({
  buildCsp: () => 'test-csp',
  buildReportOnlyCsp: () => 'test-csp-report-only',
  CSP_REPORT_PATH: '/api/csp-report',
  newNonce: () => 'test-nonce',
  supabaseOriginFrom: () => null,
}))

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: state.assurance }),
      },
    },
  }),
}))

import { middleware } from './middleware'

function request(
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {}
): NextRequest {
  return new NextRequest(new URL(path, 'https://example.com'), {
    method: init.method ?? 'GET',
    headers: init.headers,
  })
}

const sameOrigin = { origin: 'https://example.com', 'sec-fetch-site': 'same-origin' }

beforeEach(() => {
  state.configured = true
  state.trustedHost = true
  state.origin = 'https://example.com'
  state.user = null
  state.assurance = null
})

describe('middleware security headers', () => {
  it('attaches the CSP, reporting endpoint, request id, and noindex headers', async () => {
    const response = await middleware(request('/closet'))

    expect(response.headers.get('content-security-policy')).toBe('test-csp')
    expect(response.headers.get('content-security-policy-report-only')).toBe(
      'test-csp-report-only'
    )
    expect(response.headers.get('reporting-endpoints')).toBe(
      'csp-endpoint="https://example.com/api/csp-report"'
    )
    expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  })

  it('rejects an untrusted host with 421 before auth', async () => {
    state.trustedHost = false

    const response = await middleware(request('/closet'))

    expect(response.status).toBe(421)
    await expect(response.json()).resolves.toEqual({ error: 'misdirected_request' })
    expect(response.headers.get('content-security-policy')).toBe('test-csp')
  })
})

describe('middleware mutation guard', () => {
  it('rejects a mutation whose Origin does not match the request', async () => {
    const response = await middleware(
      request('/api/items', {
        method: 'POST',
        headers: { ...sameOrigin, origin: 'https://evil.example' },
      })
    )

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: 'bad_origin' })
  })

  it('rejects a cross-site mutation reported by Sec-Fetch-Site', async () => {
    const response = await middleware(
      request('/api/items', {
        method: 'POST',
        headers: { ...sameOrigin, 'sec-fetch-site': 'cross-site' },
      })
    )

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: 'cross_site_request' })
  })

  it('requires a declared length on upload routes', async () => {
    const upload = request('/api/vision', {
      method: 'POST',
      headers: { ...sameOrigin, 'sec-fetch-site': 'none' },
    })
    // A chunked upload sends no Content-Length at all.
    upload.headers.delete('content-length')

    const response = await middleware(upload)

    expect(response.status).toBe(411)
    await expect(response.json()).resolves.toEqual({ error: 'length_required' })
  })

  it('rejects an oversized JSON body before it is read', async () => {
    const response = await middleware(
      request('/api/items', {
        method: 'POST',
        headers: { ...sameOrigin, 'content-length': String(33 * 1024) },
      })
    )

    expect(response.status).toBe(413)
    await expect(response.json()).resolves.toEqual({ error: 'payload_too_large' })
  })

  it('does not apply the mutation guard to GET requests', async () => {
    const response = await middleware(
      request('/api/items', {
        headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      })
    )

    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ error: 'unauthorized' })
  })
})

describe('middleware auth routing', () => {
  it('lets a fresh clone through when Supabase is not configured', async () => {
    state.configured = false

    const response = await middleware(request('/closet'))

    expect(response.status).toBe(200)
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  })

  it('keeps public pages reachable without a session', async () => {
    for (const path of ['/login', '/privacy', '/.well-known/security.txt', '/api/health']) {
      const response = await middleware(request(path))
      expect(response.status, path).toBe(200)
    }
  })

  it('redirects an unauthenticated page request to login with a safe next path', async () => {
    const response = await middleware(request('/closet?tab=all'))

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('next')).toBe('/closet?tab=all')
  })

  it('returns a private 401 for an unauthenticated API request', async () => {
    const response = await middleware(request('/api/items'))

    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ error: 'unauthorized' })
    expect(response.headers.get('cache-control')).toBe('no-store, max-age=0')
    expect(response.headers.get('vary')).toBe('Cookie')
  })

  it('sends an authenticated visitor away from the login page', async () => {
    state.user = { id: 'user-1' }

    const response = await middleware(request('/login'))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://example.com/')
  })

  it('serves an authenticated app page', async () => {
    state.user = { id: 'user-1' }

    const response = await middleware(request('/closet'))

    expect(response.status).toBe(200)
  })
})

describe('middleware MFA step-up', () => {
  beforeEach(() => {
    state.user = { id: 'user-1' }
    state.assurance = { currentLevel: 'aal1', nextLevel: 'aal2' }
  })

  it('redirects a page request to the step-up screen', async () => {
    const response = await middleware(request('/closet'))

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname).toBe('/mfa')
    expect(location.searchParams.get('next')).toBe('/closet')
  })

  it('keeps the step-up page itself reachable', async () => {
    const response = await middleware(request('/mfa'))
    expect(response.status).toBe(200)
  })

  it('denies app APIs but allows the MFA endpoints', async () => {
    const denied = await middleware(request('/api/items'))
    expect(denied.status).toBe(401)
    await expect(denied.json()).resolves.toEqual({ error: 'mfa_required' })

    const allowed = await middleware(request('/api/account/mfa'))
    expect(allowed.status).toBe(200)
  })
})
