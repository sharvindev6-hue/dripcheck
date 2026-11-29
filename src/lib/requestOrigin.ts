import type { NextRequest } from 'next/server'
import { getServerEnv } from './env'

// Host header values are client-controlled. Only accept a plain hostname or a
// bracketed IPv6 literal, with an optional port, so a header like
// `evil.com/path` or `a@b` can never end up inside a redirect URL.
const HOST_PATTERN =
  /^(?:\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::\d{1,5})?$/i

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null
  // Proxies may append hops; the first value is the one the browser used.
  const first = value.split(',')[0]?.trim()
  return first || null
}

function safeHost(value: string | null): string | null {
  const host = firstHeaderValue(value)
  if (!host || host.length > 255) return null
  return HOST_PATTERN.test(host) ? host.toLowerCase() : null
}

function safeProto(value: string | null, request: NextRequest): 'http' | 'https' {
  const proto = firstHeaderValue(value)?.toLowerCase()
  if (proto === 'http' || proto === 'https') return proto

  // `request.nextUrl.protocol` reflects the scheme this process actually
  // received. It keeps localhost and LAN dev on http while a real deployment
  // behind TLS stays on https, without trusting a forwarded header.
  const fallback = request.nextUrl.protocol.replace(':', '').toLowerCase()
  return fallback === 'https' ? 'https' : 'http'
}

function normaliseHost(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, '')
}

// A reverse proxy that terminates TLS often rewrites Host and X-Forwarded-Host
// to its own upstream address (for example `10.90.0.2:3000`). Those are not
// client-controlled DNS names, so they cannot poison a cache or a redirect —
// and `requestOrigin()` already ignores every header once PUBLIC_ORIGIN is set.
// Rejecting them made the app answer 421 to every request behind such a proxy.
const INTERNAL_HOST =
  /^(?:localhost|0\.0\.0\.0|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|\[::1\]|\[fd[0-9a-f:]+\])(?::\d{1,5})?$/i

function isInternalHost(host: string): boolean {
  return INTERNAL_HOST.test(host)
}

/** Hosts explicitly trusted by configuration (`ALLOWED_HOSTS`, comma-separated). */
export function allowedHosts(): string[] {
  const raw = getServerEnv().ALLOWED_HOSTS
  if (!raw) return []
  return raw
    .split(',')
    .map(normaliseHost)
    .filter(Boolean)
}

function configuredOrigin(): string | null {
  const raw = getServerEnv().PUBLIC_ORIGIN
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      return null
    }
    return url.origin
  } catch {
    return null
  }
}

/**
 * True when the request Host is acceptable. With no configuration this returns
 * true (the app still works in a fresh clone); once `PUBLIC_ORIGIN` or
 * `ALLOWED_HOSTS` is set, an unknown Host is refused. That closes host-header
 * poisoning for redirects and any future cached response.
 */
export function isTrustedHost(request: NextRequest): boolean {
  const origin = configuredOrigin()
  if (origin) {
    const host = safeHost(firstHeaderValue(request.headers.get('host')))
    if (!host) return false
    if (isInternalHost(host)) return true
    // Compare the host only. The scheme is terminated by the platform proxy,
    // so requiring https here would reject healthy requests that arrive over
    // the internal http hop; TLS enforcement belongs at the edge.
    return normaliseHost(host) === normaliseHost(new URL(origin).host)
  }

  const hosts = allowedHosts()
  if (hosts.length === 0) return true
  const host = safeHost(firstHeaderValue(request.headers.get('host')))
  if (!host) return false
  const hostname = host.replace(/:\d+$/, '')
  return hosts.includes(host) || hosts.includes(hostname)
}

/**
 * `request.url` reports the bind address (0.0.0.0) when Next runs with
 * `-H 0.0.0.0`, which is not reachable from the browser. Prefer the Host
 * header and honour the forwarded host/proto used by a reverse proxy, but
 * validate both before building a URL.
 *
 * When `PUBLIC_ORIGIN` is configured it wins outright: no request header can
 * influence the origin used for redirects or auth callbacks.
 */
export function requestOrigin(request: NextRequest): string {
  const origin = configuredOrigin()
  if (origin) return origin

  const host =
    safeHost(request.headers.get('x-forwarded-host')) ??
    safeHost(request.headers.get('host'))

  if (!host) return request.nextUrl.origin

  return `${safeProto(request.headers.get('x-forwarded-proto'), request)}://${host}`
}

/** First hop of X-Forwarded-For, validated as an IP literal-ish value. */
export function clientIp(request: NextRequest): string | null {
  const forwarded = firstHeaderValue(request.headers.get('x-forwarded-for'))
  const real = firstHeaderValue(request.headers.get('x-real-ip'))
  const candidate = forwarded ?? real
  if (!candidate || candidate.length > 45) return null
  return /^[0-9a-f:.]+$/i.test(candidate) ? candidate.toLowerCase() : null
}
