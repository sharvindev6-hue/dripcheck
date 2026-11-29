import { describe, expect, it } from 'vitest'
import { safeNextPath } from './redirect'

describe('safeNextPath', () => {
  it('keeps local paths', () => {
    expect(safeNextPath('/')).toBe('/')
    expect(safeNextPath('/closet')).toBe('/closet')
    expect(safeNextPath('/looks?tab=saved')).toBe('/looks?tab=saved')
  })

  it('refuses anything that can leave the origin', () => {
    expect(safeNextPath('https://evil.example')).toBe('/')
    expect(safeNextPath('//evil.example')).toBe('/')
    expect(safeNextPath('/\\evil.example')).toBe('/')
    expect(safeNextPath('\\\\evil.example')).toBe('/')
    expect(safeNextPath('javascript:alert(1)')).toBe('/')
    expect(safeNextPath('/closet\nLocation: https://evil.example')).toBe('/')
    expect(safeNextPath(null)).toBe('/')
    expect(safeNextPath('')).toBe('/')
  })
})
