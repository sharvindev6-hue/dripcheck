import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const env = vi.hoisted(() => ({
  PUBLIC_ORIGIN: undefined as string | undefined,
  ALLOWED_HOSTS: undefined as string | undefined,
}))

vi.mock('./env', () => ({ getServerEnv: () => env }))

import { clientIp, isTrustedHost, requestOrigin } from './requestOrigin'

function request(
  headers: Record<string, string> = {},
  url = 'https://app.example.com/page'
): NextRequest {
  return {
    headers: new Headers(headers),
    nextUrl: new URL(url),
  } as unknown as NextRequest
}

beforeEach(() => {
  env.PUBLIC_ORIGIN = undefined
  env.ALLOWED_HOSTS = undefined
})

describe('requestOrigin', () => {
  it('prefers the forwarded host and protocol', () => {
    const headers = {
      host: 'internal:3000',
      'x-forwarded-host': 'dripcheck.app',
      'x-forwarded-proto': 'https',
    }

    expect(requestOrigin(request(headers))).toBe('https://dripcheck.app')
  })

  it('falls back to the URL origin when the Host header is missing or malformed', () => {
    expect(requestOrigin(request())).toBe('https://app.example.com')
    expect(requestOrigin(request({ host: 'evil.com/path' }))).toBe('https://app.example.com')
  })

  it('ignores forwarded headers once PUBLIC_ORIGIN is configured', () => {
    env.PUBLIC_ORIGIN = 'https://dripcheck.app'

    const headers = {
      host: 'evil.example',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'http',
    }

    expect(requestOrigin(request(headers))).toBe('https://dripcheck.app')
  })
})

describe('isTrustedHost', () => {
  it('accepts any host when nothing is configured', () => {
    expect(isTrustedHost(request({ host: 'anything.example' }))).toBe(true)
  })

  it('accepts only the configured public origin and internal hosts', () => {
    env.PUBLIC_ORIGIN = 'https://dripcheck.app'

    expect(isTrustedHost(request({ host: 'dripcheck.app' }))).toBe(true)
    expect(isTrustedHost(request({ host: 'DRIPCHECK.APP' }))).toBe(true)
    expect(isTrustedHost(request({ host: '10.0.0.5:3000' }))).toBe(true)
    expect(isTrustedHost(request({ host: 'localhost:3000' }))).toBe(true)
    expect(isTrustedHost(request({ host: 'evil.example' }))).toBe(false)
    expect(isTrustedHost(request({ host: 'evil.com/path' }))).toBe(false)
  })

  it('accepts hosts from ALLOWED_HOSTS, with or without a port', () => {
    env.ALLOWED_HOSTS = 'a.example, b.example:8080'

    expect(isTrustedHost(request({ host: 'a.example' }))).toBe(true)
    expect(isTrustedHost(request({ host: 'a.example:3000' }))).toBe(true)
    expect(isTrustedHost(request({ host: 'b.example:8080' }))).toBe(true)
    expect(isTrustedHost(request({ host: 'c.example' }))).toBe(false)
  })
})

describe('clientIp', () => {
  it('takes the first forwarded hop', () => {
    const headers = { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' }
    expect(clientIp(request(headers))).toBe('203.0.113.5')
  })

  it('falls back to X-Real-IP', () => {
    expect(clientIp(request({ 'x-real-ip': '2001:DB8::1' }))).toBe('2001:db8::1')
  })

  it('rejects missing, malformed, and oversized values', () => {
    expect(clientIp(request())).toBeNull()
    expect(clientIp(request({ 'x-forwarded-for': 'not-an-ip' }))).toBeNull()
    expect(clientIp(request({ 'x-forwarded-for': '1'.repeat(46) }))).toBeNull()
  })
})
