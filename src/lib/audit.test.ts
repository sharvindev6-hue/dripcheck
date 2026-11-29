import { afterEach, describe, expect, it, vi } from 'vitest'
import { audit, pseudonym } from './audit'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('pseudonym', () => {
  it('is stable for the same value', async () => {
    const first = await pseudonym('user-123')
    const second = await pseudonym('user-123')
    expect(first).toBe(second)
    expect(first).toMatch(/^[a-f0-9]{24}$/)
  })

  it('does not contain the raw identifier', async () => {
    const value = 'someone@example.com'
    const hashed = await pseudonym(value)
    expect(hashed).not.toContain('someone')
    expect(hashed).not.toContain('@')
  })

  it('handles empty input', async () => {
    expect(await pseudonym(null)).toBeNull()
    expect(await pseudonym('')).toBeNull()
  })
})

describe('audit', () => {
  it('writes one JSON line with no raw email or token', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      lines.push(String(line))
    })

    await audit('auth.magic_link.requested', {
      outcome: 'attempt',
      actor: 'someone@example.com',
      route: 'auth/magic-link',
      meta: { email: 'someone@example.com', reason: 'requested' },
    })

    expect(lines).toHaveLength(1)
    const parsed = JSON.parse(lines[0])
    expect(parsed.event).toBe('auth.magic_link.requested')
    expect(parsed.actor_hash).toMatch(/^[a-f0-9]{24}$/)
    expect(parsed.reason).toBe('requested')
    expect(lines[0]).not.toContain('someone@example.com')
  })

  it('drops sensitive keys from meta', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      lines.push(String(line))
    })

    await audit('ops.server_error', {
      meta: { token: 'secret-value', password: 'hunter2', error_code: 'x' },
    })

    expect(lines[0]).not.toContain('secret-value')
    expect(lines[0]).not.toContain('hunter2')
    expect(lines[0]).toContain('error_code')
  })

  it('never throws when the console does', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {
      throw new Error('sink down')
    })
    await expect(audit('ops.server_error')).resolves.toBeUndefined()
  })
})
