/** Every raw SQL statement in the server, prepared against the migrated schema.
 *
 *  Raw SQL is kept where Drizzle is the worse fit (vector and full-text search, unions, bulk
 *  updates, tables with no Drizzle definition), but its results are cast, not checked, so a renamed
 *  table or column would compile and fail only when that query ran. SQLite refuses to prepare a
 *  statement naming one that does not exist, so preparing each one here catches it in CI.
 *
 *  Statements are found by reading the source: the first argument of `sqlite.query/prepare/run/
 *  exec`. An interpolated `${…}` is tried as a `?` parameter, then as nothing (a fragment such as
 *  an optional `AND …` clause). What neither makes valid — a table name or a whole clause spliced
 *  in — is listed in DYNAMIC, so a new statement that cannot be checked is a decision, not a gap. */

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { sqlite } from './db.ts'

const SERVER = join(import.meta.dir, '..')

/** Statements built from parts this test cannot fill in, per file; each is covered by its own tests. */
const DYNAMIC: Record<string, number> = {
  'routes/history.ts': 2,                  // a UNION of two queries built separately
  'lib/files/collection-coverage.ts': 1,   // a WHERE clause spliced in whole
  'lib/reembed.ts': 3,                     // the vector table's name
  'lib/chat-title.ts': 1,                  // the table and column names
}

const CALL = /sqlite\.(?:query|prepare|run|exec)\(\s*(`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'test-support' ? [] : sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [path] : []
  })
}

/** True when SQLite accepts the statement with its interpolations filled in either way. */
function prepares(sql: string): boolean {
  const variants = sql.includes('${') ? [sql.replace(/\$\{[^}]*\}/g, '?'), sql.replace(/\$\{[^}]*\}/g, '')] : [sql]
  for (const variant of variants) {
    try { sqlite.prepare(variant); return true } catch { /* try the next */ }
  }
  return false
}

function errorOf(sql: string): string {
  try { sqlite.prepare(sql.replace(/\$\{[^}]*\}/g, '?')); return '' } catch (e) { return e instanceof Error ? e.message : String(e) }
}

describe('raw SQL', () => {
  // migrations.ts creates and alters the schema itself; its statements are not queries against it.
  const files = sourceFiles(SERVER).filter(f => !f.endsWith('migrations.ts'))
  const found = files.map(f => ({ file: relative(SERVER, f), statements: [...readFileSync(f, 'utf8').matchAll(CALL)].map(m => m[1].slice(1, -1)) }))

  test('statements were found', () => {
    // Guards the guard: a changed call style would otherwise make every check below pass vacuously.
    expect(found.reduce((n, f) => n + f.statements.length, 0)).toBeGreaterThan(150)
  })

  test('every statement prepares against the schema', () => {
    const failing: string[] = []
    const dynamic: Record<string, number> = {}
    for (const { file, statements } of found) {
      for (const sql of statements) {
        if (prepares(sql)) continue
        if (!sql.includes('${')) { failing.push(`${file}: ${errorOf(sql)} — ${sql.replace(/\s+/g, ' ').trim().slice(0, 120)}`); continue }
        dynamic[file] = (dynamic[file] ?? 0) + 1
      }
    }
    expect(failing).toEqual([])
    expect(dynamic).toEqual(DYNAMIC)
  })
})
