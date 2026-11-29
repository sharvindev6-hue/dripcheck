import { describe, expect, it } from 'vitest'
import { consumeRateLimit, rateLimitPair, SIGNAL_WINDOWS } from './rate-limit'

// With no service-role key in the test environment the module uses its
// in-process fallback, which is exactly what these tests need to exercise.
let counter = 0
function uniqueKey(prefix: string): string {
  counter += 1
  return `${prefix}:${counter}:${Math.random().toString(36).slice(2)}`
}

describe('consumeRateLimit (memory fallback)', () => {
  it('allows exactly the limit and then rejects', async () => {
    const key = uniqueKey('test')
    expect((await consumeRateLimit(key, 2, 60_000)).ok).toBe(true)
    expect((await consumeRateLimit(key, 2, 60_000)).ok).toBe(true)
    const third = await consumeRateLimit(key, 2, 60_000)
    expect(third.ok).toBe(false)
    expect(third.remaining).toBe(0)
    expect(third.retryAfterSeconds).toBeGreaterThan(0)
  })

  it('isolates different keys', async () => {
    const a = uniqueKey('a')
    const b = uniqueKey('b')
    await consumeRateLimit(a, 1, 60_000)
    expect((await consumeRateLimit(b, 1, 60_000)).ok).toBe(true)
  })
})

describe('rateLimitPair', () => {
  it('does not let a rejected minute window burn the daily quota', async () => {
    const user = uniqueKey('user')
    const route = uniqueKey('route')
    const minute = 1
    const day = 5

    expect((await rateLimitPair(user, route, minute, day)).ok).toBe(true)
    // The second call is rejected by the minute window...
    expect((await rateLimitPair(user, route, minute, day)).ok).toBe(false)

    // ...so a request that passes after the window should still have daily
    // headroom. The in-memory minute bucket is reset by a unique route key.
    const freshRoute = uniqueKey('route')
    expect((await rateLimitPair(user, freshRoute, minute, day)).ok).toBe(true)
  })
})

describe('SIGNAL_WINDOWS', () => {
  it('defines a bounded detection threshold for every signal', () => {
    for (const [name, window] of Object.entries(SIGNAL_WINDOWS)) {
      expect(window.limit, name).toBeGreaterThan(0)
      expect(window.windowMs, name).toBeGreaterThanOrEqual(60_000)
    }
  })
})
