/** History read/write paths must clean memory vectors and preserve user-pinned memories, and
 *  "recreate memories" must never discard the old set before its replacement succeeds. */
import '../lib/test-support/test-env.ts'

import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'bun:test'
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, spaces, chatSessions, messages, spaceMemories, sqlite, EMBED_DIMS } from '../lib/db.ts'
import { historyRouter } from './history.ts'
import { memoriesRouter } from './memories.ts'
import { replaceExtractedMemories } from '../lib/memory/index.ts'
import { seedUser, sendAs, sseEvents, type Send } from '../lib/test-support/test-user.ts'
import { startFakeEmbeddings } from '../lib/test-support/fake-embeddings.ts'
import { startFakeOpenAI } from '../lib/test-support/fake-openai.ts'
import { envOverride } from '../lib/test-support/env-override.ts'

const app = new Hono().route('/history', historyRouter)
const spacesApp = new Hono().route('/spaces', memoriesRouter)
const USER = 'hm-user'
const SPACE = '11111111-1111-4111-8111-111111111111'
const now = new Date()
let send: Send
let spacesSend: Send
let embedServer: ReturnType<typeof startFakeEmbeddings>

beforeAll(async () => {
  embedServer = startFakeEmbeddings(EMBED_DIMS)
  const cookie = await seedUser(USER)
  send = sendAs(app, cookie)
  spacesSend = sendAs(spacesApp, cookie)
  await db.insert(spaces).values({ id: SPACE, name: 'hm', userId: USER, createdAt: now, updatedAt: now })
})
afterAll(() => embedServer.stop())

const embedModels = () => ({
  EMBED_BASE_URL: embedServer.baseURL, EMBED_API_KEY: 'test', EMBED_MODEL: 'fake-embed',
})

beforeEach(async () => {
  sqlite.run('DELETE FROM memory_embeddings WHERE memory_id IN (SELECT id FROM space_memories WHERE space_id = ?)', [SPACE])
  await db.delete(chatSessions).where(eq(chatSessions.userId, USER))
  await db.delete(spaceMemories).where(eq(spaceMemories.spaceId, SPACE))
})

async function seedChat(id: string) {
  await db.insert(chatSessions).values({
    id, title: id, userId: USER, spaceId: SPACE, createdAt: now, updatedAt: now,
  })
}

async function seedMemory(id: string, sessionId: string, extra: Partial<typeof spaceMemories.$inferInsert> = {}) {
  await db.insert(spaceMemories).values({
    id, spaceId: SPACE, content: id, source: 'extraction', sessionId,
    createdAt: now, updatedAt: now, ...extra,
  })
  sqlite.run('INSERT INTO memory_embeddings(memory_id, embedding) VALUES (?,?)',
    [id, JSON.stringify(Array(EMBED_DIMS).fill(0.01))])
}

const memoryIds = async () =>
  (await db.select({ id: spaceMemories.id }).from(spaceMemories).where(eq(spaceMemories.spaceId, SPACE)))
    .map(r => r.id).sort()

const embeddedIds = () =>
  (sqlite.query('SELECT memory_id FROM memory_embeddings').all() as Array<{ memory_id: string }>)
    .map(r => r.memory_id)

describe('history memory cleanup', () => {
  test('moving a chat out of a space removes auto memories and their vectors, keeping pinned and manual ones', async () => {
    await seedChat('hm-move')
    await seedMemory('hm-move-auto', 'hm-move')
    await seedMemory('hm-move-pin', 'hm-move', { alwaysKeep: true })
    await seedMemory('hm-move-man', 'hm-move', { source: 'manual' })

    const res = await send('PATCH', '/history/hm-move', { spaceId: null })
    expect(res.status).toBe(200)
    expect(await memoryIds()).toEqual(['hm-move-man', 'hm-move-pin'])
    expect(embeddedIds()).not.toContain('hm-move-auto')
    expect(embeddedIds()).toContain('hm-move-pin')
    expect(embeddedIds()).toContain('hm-move-man')
  })

  test('deleting a chat removes auto memories and vectors, keeping pinned and manual ones', async () => {
    await seedChat('hm-del')
    await seedMemory('hm-del-auto', 'hm-del')
    await seedMemory('hm-del-pin', 'hm-del', { alwaysKeep: true })
    await seedMemory('hm-del-man', 'hm-del', { source: 'manual' })

    const res = await send('DELETE', '/history/hm-del')
    expect(res.status).toBe(200)
    expect(await memoryIds()).toEqual(['hm-del-man', 'hm-del-pin'])
    expect(embeddedIds()).not.toContain('hm-del-auto')
    expect(embeddedIds()).toContain('hm-del-pin')
    expect(embeddedIds()).toContain('hm-del-man')
  })
})

/** Recreate runs in the background; wait for the expected final state rather than a fixed sleep. */
async function waitFor(check: () => Promise<boolean> | boolean, ms = 2000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await check()) return true
    await Bun.sleep(10)
  }
  return false
}

describe('recreate memories safety', () => {
  test('keeps old memories when the extraction model fails', async () => {
    await seedChat('hm-fail')
    await db.insert(messages).values([
      { id: 'hm-fail-u', sessionId: 'hm-fail', role: 'user', content: 'I prefer TypeScript for all new projects.', createdAt: now },
      { id: 'hm-fail-a', sessionId: 'hm-fail', role: 'assistant', content: 'Noted, TypeScript it is.', createdAt: now },
    ])
    await seedMemory('hm-fail-old', 'hm-fail')
    const model = startFakeOpenAI([{ error: { status: 400, message: 'model refused' } }])
    const restore = envOverride({
      ...embedModels(),
      CHAT_BASE_URL: model.baseURL, CHAT_API_KEY: 'test', CHAT_MODEL: 'fake',
      SMALL_BASE_URL: model.baseURL, SMALL_API_KEY: 'test', SMALL_MODEL: 'fake',
    })
    try {
      expect((await send('POST', '/history/hm-fail/recreate-memories')).status).toBe(200)
      // Let the background extraction reach the failing model and settle.
      expect(await waitFor(() => model.callCount >= 1)).toBe(true)
      await Bun.sleep(100)
      expect(await memoryIds()).toEqual(['hm-fail-old'])
      expect(embeddedIds()).toContain('hm-fail-old')
    } finally {
      restore(); model.stop()
    }
  })

  test('replaces old memories and cleans their vectors once extraction succeeds', async () => {
    await seedChat('hm-ok')
    await db.insert(messages).values([
      { id: 'hm-ok-u', sessionId: 'hm-ok', role: 'user', content: 'I prefer TypeScript for all new projects.', createdAt: now },
      { id: 'hm-ok-a', sessionId: 'hm-ok', role: 'assistant', content: 'Noted, TypeScript it is.', createdAt: now },
    ])
    await seedMemory('hm-ok-old', 'hm-ok')
    const model = startFakeOpenAI([{ text: ['- The user prefers TypeScript for new projects.'] }])
    const restore = envOverride({
      ...embedModels(),
      CHAT_BASE_URL: model.baseURL, CHAT_API_KEY: 'test', CHAT_MODEL: 'fake',
      SMALL_BASE_URL: model.baseURL, SMALL_API_KEY: 'test', SMALL_MODEL: 'fake',
    })
    try {
      expect((await send('POST', '/history/hm-ok/recreate-memories')).status).toBe(200)
      expect(await waitFor(async () => {
        const ids = await memoryIds()
        // The old rows are replaced before their vectors are cleaned up, so wait for both.
        return !ids.includes('hm-ok-old') && ids.length === 1 && !embeddedIds().includes('hm-ok-old')
      })).toBe(true)
      expect(embeddedIds()).not.toContain('hm-ok-old')
      const rows = await db.select().from(spaceMemories).where(eq(spaceMemories.sessionId, 'hm-ok'))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ source: 'extraction' })
      expect(rows[0].content).toContain('TypeScript')
      expect(embeddedIds()).toContain(rows[0].id)
    } finally {
      restore(); model.stop()
    }
  })

  test('replacement helper leaves old memory untouched when aborted before starting', async () => {
    await seedChat('hm-abort')
    await seedMemory('hm-abort-old', 'hm-abort')
    const controller = new AbortController()
    controller.abort()
    await expect(replaceExtractedMemories(SPACE, [{ sessionId: 'hm-abort', facts: [] }], {
      sessionId: 'hm-abort', signal: controller.signal,
    })).rejects.toThrow()
    expect(await memoryIds()).toEqual(['hm-abort-old'])
    expect(embeddedIds()).toContain('hm-abort-old')
  })

  test('the SSE space recreate route keeps old memories when a chat extraction fails', async () => {
    await seedChat('hm-sse-fail')
    await db.insert(messages).values([
      { id: 'hm-sse-fail-u', sessionId: 'hm-sse-fail', role: 'user', content: 'I prefer TypeScript for all new projects.', createdAt: now },
      { id: 'hm-sse-fail-a', sessionId: 'hm-sse-fail', role: 'assistant', content: 'Noted, TypeScript it is.', createdAt: now },
    ])
    await seedMemory('hm-sse-old', 'hm-sse-fail')
    const model = startFakeOpenAI([{ error: { status: 400, message: 'model refused' } }])
    const restore = envOverride({
      ...embedModels(),
      CHAT_BASE_URL: model.baseURL, CHAT_API_KEY: 'test', CHAT_MODEL: 'fake',
      SMALL_BASE_URL: model.baseURL, SMALL_API_KEY: 'test', SMALL_MODEL: 'fake',
    })
    try {
      const res = await spacesSend('POST', `/spaces/${SPACE}/recreate-memories`)
      expect(res.status).toBe(200)
      const events = await sseEvents(res)
      expect(events.at(-1)).toEqual({ done: true, total: 1, errors: 1 })
      expect(await memoryIds()).toEqual(['hm-sse-old'])
      expect(embeddedIds()).toContain('hm-sse-old')
    } finally {
      restore(); model.stop()
    }
  })
})
