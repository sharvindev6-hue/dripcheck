import { describe, expect, it } from 'vitest'
import { isValidTotpCode, normalizeTotpCode, requiresStepUp } from './mfa'

describe('requiresStepUp', () => {
  it('asks for a second factor only when one exists and is unmet', () => {
    expect(requiresStepUp({ currentLevel: 'aal1', nextLevel: 'aal2' })).toBe(true)
  })

  it('does not ask again after the session reached aal2', () => {
    expect(requiresStepUp({ currentLevel: 'aal2', nextLevel: 'aal2' })).toBe(false)
  })

  it('does not ask an account with no verified factor', () => {
    expect(requiresStepUp({ currentLevel: 'aal1', nextLevel: 'aal1' })).toBe(false)
    expect(requiresStepUp({ currentLevel: null, nextLevel: null })).toBe(false)
    expect(requiresStepUp(null)).toBe(false)
  })
})

describe('TOTP input', () => {
  it('accepts exactly six digits, with optional spaces', () => {
    expect(normalizeTotpCode('123 456')).toBe('123456')
    expect(isValidTotpCode(normalizeTotpCode('123 456'))).toBe(true)
    expect(isValidTotpCode('123456')).toBe(true)
  })

  it('rejects anything else', () => {
    expect(isValidTotpCode('12345')).toBe(false)
    expect(isValidTotpCode('1234567')).toBe(false)
    expect(isValidTotpCode('12345a')).toBe(false)
    expect(isValidTotpCode('')).toBe(false)
  })
})
