/** Server logging with levels, set by `LOG_LEVEL` (debug, info, warn, error; default info).
 *
 *  `info` is what an operator reads: requests, each turn's summary, jobs, admin actions, startup.
 *  `debug` adds the per-step trace of a turn (searches, fetches, rewrites, reranking). Writes go
 *  through `console`, so index.ts's timestamp prefix applies. */

import { config } from './config.ts'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

/** The level `raw` names, or null when it names none. */
export function parseLogLevel(raw: string | undefined): LogLevel | null {
  const value = raw?.trim().toLowerCase()
  return value && value in RANK ? value as LogLevel : null
}

let threshold: LogLevel = parseLogLevel(config.logLevel) ?? 'info'

/** For tests; the server reads LOG_LEVEL once at load. */
export function setLogLevel(level: LogLevel): void {
  threshold = level
}

const enabled = (level: LogLevel) => RANK[level] >= RANK[threshold]

export const log = {
  debug: (...args: unknown[]) => { if (enabled('debug')) console.log(...args) },
  info: (...args: unknown[]) => { if (enabled('info')) console.log(...args) },
  warn: (...args: unknown[]) => { if (enabled('warn')) console.warn(...args) },
  error: (...args: unknown[]) => { if (enabled('error')) console.error(...args) },
}

/** Timed call helper — logs label, target, and elapsed ms. */
export async function timed<T>(label: string, target: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now()
  try {
    const result = await fn()
    const ms = (performance.now() - start).toFixed(0)
    log.debug(`  [${label}] ${target} — ${ms}ms`)
    return result
  } catch (err) {
    const ms = (performance.now() - start).toFixed(0)
    log.error(`  [${label}] ${target} — ${ms}ms ERROR: ${err}`)
    throw err
  }
}
