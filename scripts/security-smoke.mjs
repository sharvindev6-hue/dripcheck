#!/usr/bin/env node
// Post-deploy security smoke test.
//
// Usage:
//   node scripts/security-smoke.mjs https://your-app.example
//
// It verifies the controls that only exist at the edge and can only be proven
// against a running deployment: HSTS, the nonce CSP, framing and referrer
// policy, no framework banner, security.txt, and that an unauthenticated API
// mutation is rejected. Exit code is non-zero when any check fails, so it can
// gate a deploy step.

const target = (process.argv[2] ?? process.env.SMOKE_TARGET ?? '').replace(/\/+$/, '')

if (!/^https?:\/\//i.test(target)) {
  console.error('usage: node scripts/security-smoke.mjs https://your-app.example')
  process.exit(2)
}

const results = []
let failed = 0

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  if (!ok) failed += 1
}

async function get(path, init) {
  const response = await fetch(`${target}${path}`, {
    redirect: 'manual',
    ...init,
  })
  return response
}

let page
try {
  page = await get('/login')
} catch (error) {
  console.error(`could not reach ${target}: ${error.message}`)
  process.exit(2)
}

const headers = page.headers
const csp = headers.get('content-security-policy') ?? ''
const scriptSrc = csp.split(';').map(part => part.trim()).find(part => part.startsWith('script-src')) ?? ''

check('HTTPS response', page.status < 500, `status ${page.status}`)
check('HSTS', /max-age=\d{6,}/.test(headers.get('strict-transport-security') ?? ''))
check('X-Content-Type-Options', headers.get('x-content-type-options') === 'nosniff')
check('X-Frame-Options', (headers.get('x-frame-options') ?? '').toUpperCase() === 'DENY')
check('Referrer-Policy', headers.get('referrer-policy') === 'no-referrer')
check('COOP', (headers.get('cross-origin-opener-policy') ?? '').startsWith('same-origin'))
check('Permissions-Policy present', Boolean(headers.get('permissions-policy')))
check('No X-Powered-By', !headers.get('x-powered-by'))
check('CSP nonce present', /'nonce-[A-Za-z0-9]+'/.test(scriptSrc), scriptSrc)
check('CSP has no script unsafe-inline', !/script-src[^;]*'unsafe-inline'/.test(csp))
check('CSP frame-ancestors none', /frame-ancestors 'none'/.test(csp))
check('CSP report-uri', /report-uri \/api\/csp-report/.test(csp))
check('No caching of personal HTML', !/public/.test(headers.get('cache-control') ?? ''))

const html = await page.text().catch(() => '')
const nonce = csp.match(/'nonce-([A-Za-z0-9]+)'/)?.[1]
check('HTML scripts carry the same nonce', Boolean(nonce) && html.includes(`nonce="${nonce}"`))

try {
  const txt = await get('/.well-known/security.txt')
  const body = await txt.text()
  check('security.txt served', txt.status === 200 && /^Contact:/m.test(body), `status ${txt.status}`)
} catch (error) {
  check('security.txt served', false, error.message)
}

try {
  const health = await get('/api/health')
  check('health endpoint', health.status === 200, `status ${health.status}`)
} catch (error) {
  check('health endpoint', false, error.message)
}

try {
  const unauth = await fetch(`${target}/api/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: target },
    body: '{}',
    redirect: 'manual',
  })
  check(
    'unauthenticated mutation rejected',
    unauth.status === 401 || unauth.status === 403,
    `status ${unauth.status}`
  )
} catch (error) {
  check('unauthenticated mutation rejected', false, error.message)
}

try {
  const report = await fetch(`${target}/api/csp-report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/csp-report' },
    body: JSON.stringify({ 'csp-report': { 'violated-directive': 'script-src' } }),
  })
  check('CSP collector accepts reports', report.status === 204, `status ${report.status}`)
} catch (error) {
  check('CSP collector accepts reports', false, error.message)
}

for (const result of results) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.detail ? ` — ${result.detail}` : ''}`)
}

console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed === 0 ? 0 : 1)
