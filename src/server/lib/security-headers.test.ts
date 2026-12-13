import { describe, expect, test } from 'bun:test'
import { DEFAULT_CSP, corsOriginFromEnv, cspFromEnv } from './security-headers.ts'

describe('cspFromEnv', () => {
  test('unset, empty or blank keeps the default', () => {
    for (const raw of [undefined, '', '   ']) expect(cspFromEnv(raw)).toBe(DEFAULT_CSP)
  })
  test('only "off" disables it', () => {
    expect(cspFromEnv('off')).toBeNull()
    expect(cspFromEnv(' OFF ')).toBeNull()
  })
  test('a custom policy replaces the default', () => {
    expect(cspFromEnv("default-src 'self'")).toBe("default-src 'self'")
  })
  test('the default restricts images to this origin', () => {
    expect(DEFAULT_CSP).toContain("img-src 'self' data: blob:")
  })
})

describe('corsOriginFromEnv', () => {
  test('unset, empty and * mean same-origin only', () => {
    for (const raw of [undefined, '', ' ', '*', ' * ']) expect(corsOriginFromEnv(raw)).toBeNull()
  })
  test('an explicit origin is allowed', () => {
    expect(corsOriginFromEnv('https://q.example')).toBe('https://q.example')
  })
})
