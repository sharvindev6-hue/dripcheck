// One audited implementation of the "next" redirect guard. Three copies of
// this logic used to live in middleware, login and the auth callback; keeping
// it in one place is what stops an open redirect from reappearing after an
// edit to only one of them.
//
// Only same-origin absolute paths are allowed. Protocol-relative URLs,
// backslash-normalised paths (browsers treat `\` like `/`), and control
// characters that can smuggle a second header are rejected.

export function safeNextPath(value: string | null | undefined): string {
  if (!value) return '/'
  if (!value.startsWith('/')) return '/'
  if (value.startsWith('//')) return '/'
  if (value.includes('\\')) return '/'
  if (/[\u0000-\u001f\u007f]/.test(value)) return '/'
  return value
}
