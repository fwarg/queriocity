/** Pruning old monitor runs must leave no searchable chat chunks or on-disk images behind. */
import './test-support/test-env.ts'

import { describe, expect, test, beforeAll, afterAll } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { db, users, monitors, monitorRuns, chatSessions, messages, sqlite, EMBED_DIMS } from './db.ts'
import { runMonitorNow, monitorRunState } from './monitor-runner.ts'
import { envOverride } from './test-support/env-override.ts'
import { startFakeOpenAI } from './test-support/fake-openai.ts'
import { startFakeSearxng } from './test-support/fake-searxng.ts'

const USER = 'u-monitor-prune'
const MONITOR = 'monitor-prune-1'
const OLD_SESSION = 'monitor-prune-old-session'
const OLD_RUN = 'monitor-prune-old-run'
const OLD_CHUNK = 'monitor-prune-old-chunk'
const now = new Date()
const oldAt = new Date(now.getTime() - 86_400_000)

let model: ReturnType<typeof startFakeOpenAI>
let searxng: ReturnType<typeof startFakeSearxng>
let imageDir = ''
let restoreEnv: () => void

beforeAll(async () => {
  await mkdir('/tmp/opencode', { recursive: true })
  imageDir = await mkdtemp(join('/tmp/opencode', 'monitor-prune-'))
  model = startFakeOpenAI([{ text: ['News.'] }])
  searxng = startFakeSearxng()
  restoreEnv = envOverride({
    CHAT_BASE_URL: model.baseURL, CHAT_API_KEY: 'test', CHAT_MODEL: 'fake',
    SEARXNG_URL: searxng.url, SPEJAREN_URL: '', SEARCH_API_PROVIDER: '', RERANK_MODEL: '',
    IMAGE_STORAGE_DIR: imageDir,
  })

  await db.insert(users).values({ id: USER, email: `${USER}@test.invalid`, createdAt: now, updatedAt: now })
  await db.insert(monitors).values({
    id: MONITOR, userId: USER, name: 'prune', promptText: 'what changed?', intervalMinutes: 1440,
    keepCount: 1, createdAt: now, updatedAt: now,
  })
  await db.insert(chatSessions).values({
    id: OLD_SESSION, title: 'old run', userId: USER, createdAt: oldAt, updatedAt: oldAt,
  })
  await db.insert(messages).values([
    { id: 'monitor-prune-old-u', sessionId: OLD_SESSION, role: 'user', content: 'what changed?', createdAt: oldAt },
    { id: 'monitor-prune-old-a', sessionId: OLD_SESSION, role: 'assistant', content: `Old answer ![chart](/images/${USER}/old.png)`, createdAt: oldAt },
  ])
  await db.insert(monitorRuns).values({
    id: OLD_RUN, monitorId: MONITOR, userId: USER, sessionId: OLD_SESSION, runAt: oldAt,
  })

  sqlite.run('INSERT INTO chat_chunk_meta(chunk_id, session_id, content) VALUES (?,?,?)',
    [OLD_CHUNK, OLD_SESSION, 'old answer that was indexed for search'])
  sqlite.run('INSERT INTO chat_chunks(chunk_id, embedding) VALUES (?,?)',
    [OLD_CHUNK, JSON.stringify(Array(EMBED_DIMS).fill(0.1))])

  await mkdir(join(imageDir, USER), { recursive: true })
  await writeFile(join(imageDir, USER, 'old.png'), 'fake image')
})

afterAll(async () => {
  restoreEnv(); model.stop(); searxng.stop()
  await rm(imageDir, { recursive: true, force: true })
})

describe('monitor run pruning', () => {
  test('removes the pruned session\'s chat index and referenced images', async () => {
    const monitor = (await db.select().from(monitors).where(eq(monitors.id, MONITOR)).get())!
    expect(await runMonitorNow(monitor, USER)).toBe(true)
    for (let i = 0; i < 300 && monitorRunState(MONITOR, USER).running; i++) await Bun.sleep(10)
    expect(monitorRunState(MONITOR, USER).running).toBe(false)

    const runs = await db.select().from(monitorRuns).where(eq(monitorRuns.monitorId, MONITOR))
    expect(runs.map(r => r.sessionId)).not.toContain(OLD_SESSION)
    expect(runs).toHaveLength(1)
    expect(await db.select().from(chatSessions).where(eq(chatSessions.id, OLD_SESSION)).get()).toBeUndefined()

    const meta = sqlite.query('SELECT chunk_id FROM chat_chunk_meta WHERE session_id = ?').all(OLD_SESSION) as unknown[]
    const chunks = sqlite.query('SELECT chunk_id FROM chat_chunks WHERE chunk_id = ?').all(OLD_CHUNK) as unknown[]
    expect(meta).toEqual([])
    expect(chunks).toEqual([])
    expect(existsSync(join(imageDir, USER, 'old.png'))).toBe(false)
  })
})
