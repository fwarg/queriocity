import { describe, expect, test, afterEach, spyOn } from 'bun:test'
import { log, parseLogLevel, setLogLevel } from './log.ts'

afterEach(() => setLogLevel('info'))

/** Which of the four levels reach the console at the current setting. */
function written(): string[] {
  const out: string[] = []
  const spies = [spyOn(console, 'log'), spyOn(console, 'warn'), spyOn(console, 'error')]
  for (const s of spies) s.mockImplementation((...a: unknown[]) => { out.push(String(a[0])) })
  log.debug('debug'); log.info('info'); log.warn('warn'); log.error('error')
  for (const s of spies) s.mockRestore()
  return out
}

describe('log', () => {
  test('info by default hides only debug', () => {
    expect(written()).toEqual(['info', 'warn', 'error'])
  })
  test('each level shows itself and everything more severe', () => {
    setLogLevel('debug'); expect(written()).toEqual(['debug', 'info', 'warn', 'error'])
    setLogLevel('warn'); expect(written()).toEqual(['warn', 'error'])
    setLogLevel('error'); expect(written()).toEqual(['error'])
  })
  test('parseLogLevel accepts the four names in any case, nothing else', () => {
    expect(parseLogLevel(' DEBUG ')).toBe('debug')
    expect(parseLogLevel('verbose')).toBeNull()
    expect(parseLogLevel(undefined)).toBeNull()
  })
})
