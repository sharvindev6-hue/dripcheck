import { describe, expect, it } from 'vitest'
import { buildCsp, buildReportOnlyCsp, newNonce, supabaseOriginFrom } from './csp'

function directive(policy: string, name: string): string {
  return policy
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(`${name} `)) ?? ''
}

describe('buildCsp', () => {
  const policy = buildCsp({
    nonce: 'abc123',
    dev: false,
    supabaseOrigin: 'https://db.example.co',
  })

  it('binds script-src to the response nonce', () => {
    const script = directive(policy, 'script-src')
    expect(script).toContain("'nonce-abc123'")
    expect(script).toContain("'strict-dynamic'")
  })

  it('never allows inline script', () => {
    expect(directive(policy, 'script-src')).not.toContain('unsafe-inline')
    expect(policy).not.toContain("'unsafe-eval'")
  })

  it('allows eval only in development', () => {
    const dev = buildCsp({ nonce: 'n', dev: true })
    expect(directive(dev, 'script-src')).toContain("'unsafe-eval'")
  })

  it('locks framing and objects down', () => {
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).toContain("object-src 'none'")
    expect(policy).toContain("base-uri 'self'")
    expect(policy).toContain("form-action 'self'")
  })

  it('keeps the configured Supabase origin in connect-src', () => {
    expect(directive(policy, 'connect-src')).toContain('https://db.example.co')
    expect(directive(policy, 'img-src')).toContain('https://db.example.co')
  })

  it('reports violations to the app collector', () => {
    expect(policy).toContain('report-uri /api/csp-report')
  })
})

describe('buildReportOnlyCsp', () => {
  it('adds Trusted Types reporting without enforcing it', () => {
    const enforced = buildCsp({ nonce: 'n', dev: false })
    const reportOnly = buildReportOnlyCsp({ nonce: 'n', dev: false })
    expect(enforced).not.toContain('require-trusted-types-for')
    expect(reportOnly).toContain("require-trusted-types-for 'script'")
  })
})

describe('newNonce', () => {
  it('is unpredictable and differs per response', () => {
    const values = new Set(Array.from({ length: 50 }, () => newNonce()))
    expect(values.size).toBe(50)
    for (const value of values) {
      expect(value).toMatch(/^[a-f0-9]{32}$/)
    }
  })
})

describe('supabaseOriginFrom', () => {
  it('normalises a URL and rejects garbage', () => {
    expect(supabaseOriginFrom('https://xyz.supabase.co/rest/v1')).toBe('https://xyz.supabase.co')
    expect(supabaseOriginFrom('not a url')).toBe('')
    expect(supabaseOriginFrom(undefined)).toBe('')
  })
})
