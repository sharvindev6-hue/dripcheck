/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV !== 'production'

/**
 * Static security headers. The Content-Security-Policy is NOT here: it needs a
 * fresh nonce per response, so middleware builds it (see src/lib/csp.ts).
 *
 * @type {{ key: string, value: string }[]}
 */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  // No referrer leaves the app: signed Supabase URLs and stock photos never
  // learn which screen the user is on.
  { key: 'Referrer-Policy', value: 'no-referrer' },
  // Camera/mic/geolocation are not used by the product. The add screen opens
  // the OS file/camera picker, which does not require the camera permission.
  {
    key: 'Permissions-Policy',
    value:
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), ' +
      'magnetometer=(), gyroscope=(), accelerometer=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  ...(isDev
    ? []
    : [
        {
          key: 'Strict-Transport-Security',
          value: 'max-age=63072000; includeSubDomains; preload',
        },
      ]),
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Native ONNX/Sharp modules must stay outside the server bundle.
  serverExternalPackages: ['@huggingface/transformers', 'onnxruntime-node', 'sharp'],
  experimental: {
    // No Server Actions are used, but if one is added its body is capped too.
    serverActions: { bodySizeLimit: '32kb' },
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]
  },
  async rewrites() {
    return [
      { source: '/.well-known/security.txt', destination: '/api/security-txt' },
    ]
  },
  images: {
    // Legacy public photos (seed data) plus Supabase signed URLs.
    remotePatterns: [
      { protocol: 'https', hostname: '**.supabase.co' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
    ],
    dangerouslyAllowSVG: false,
  },
}

export default nextConfig
