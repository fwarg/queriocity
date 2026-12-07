/** Env parsing: a bad or empty value falls back to the default instead of reaching the server as NaN. */
import { describe, expect, test } from 'bun:test'
import { envOverride } from './test-support/env-override.ts'
import { envString, envInt, envFloat, envFlag, config } from './config.ts'

const V = 'QUERIOCITY_CONFIG_TEST'
const withValue = <T>(value: string | undefined, read: () => T): T => {
  const restore = envOverride({ [V]: '' })
  if (value === undefined) delete process.env[V]
  else process.env[V] = value
  try { return read() } finally { restore() }
}

describe('envInt', () => {
  test('takes a valid integer', () => {
    expect(withValue('8', () => envInt(V, 15))).toBe(8)
    expect(withValue(' 8 ', () => envInt(V, 15))).toBe(8)
  })
  // docker's env_file sets `NAME=` to the empty string, which parseInt turns into NaN.
  test('falls back when unset, empty or not a number', () => {
    for (const raw of [undefined, '', '   ', 'lots']) expect(withValue(raw, () => envInt(V, 15))).toBe(15)
  })
  // Image steps are forwarded to the diffusion server: zero steps is no request, and some servers hang on it.
  test('falls back below the minimum', () => {
    expect(withValue('0', () => envInt(V, 15, 1))).toBe(15)
    expect(withValue('-4', () => envInt(V, 15, 1))).toBe(15)
    expect(withValue('0', () => envInt(V, 15, 0))).toBe(0)
  })
})

describe('envFloat, envFlag and envString', () => {
  test('envFloat parses or falls back', () => {
    expect(withValue('0.25', () => envFloat(V, 1))).toBe(0.25)
    expect(withValue('', () => envFloat(V, 1))).toBe(1)
  })
  test('envFlag reads true/false in any case, else the default', () => {
    expect(withValue('TRUE', () => envFlag(V))).toBe(true)
    expect(withValue('false', () => envFlag(V, true))).toBe(false)
    expect(withValue('yes', () => envFlag(V, true))).toBe(true)
    expect(withValue(undefined, () => envFlag(V))).toBe(false)
  })
  test('envString trims and treats empty as unset', () => {
    expect(withValue('  x ', () => envString(V))).toBe('x')
    expect(withValue('  ', () => envString(V))).toBeUndefined()
  })
})

test('config is read once and cannot be changed', () => {
  expect(Object.isFrozen(config)).toBe(true)
  expect(config.port).toBeGreaterThan(0)
})
