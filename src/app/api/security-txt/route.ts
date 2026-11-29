import { NextRequest } from 'next/server'
import { getServerEnv } from '@/lib/env'
import { requestOrigin } from '@/lib/requestOrigin'

export const dynamic = 'force-dynamic'

/**
 * RFC 9116 security.txt. Served through a rewrite from
 * `/.well-known/security.txt` so the canonical location works.
 */
export function GET(request: NextRequest) {
  const origin = requestOrigin(request)
  const configured = getServerEnv().SECURITY_CONTACT?.trim()
  const contact =
    configured && /^(mailto:|https:\/\/)/i.test(configured) ? configured : `${origin}/privacy`

  const body = [
    `Contact: ${contact}`,
    'Expires: 2027-12-31T23:59:59.000Z',
    'Preferred-Languages: en',
    `Canonical: ${origin}/.well-known/security.txt`,
    `Policy: ${origin}/privacy`,
    'Disclosure: Please report vulnerabilities privately. Do not open a public issue.',
    '',
  ].join('\n')

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
