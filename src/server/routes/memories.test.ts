/** The space memory routes: closed to everyone but the space's owner, and what each write leaves behind. */
import '../lib/test-support/test-env.ts'

import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'bun:test'
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, spaces, spaceMemories, spaceFiles, uploadedFiles, EMBED_DIMS } from '../lib/db.ts'
import { memoriesRouter } from './memories.ts'
import { seedUser, sendAs, sseEvents, type Send } from '../lib/test-support/test-user.ts'
import { startFakeEmbeddings } from '../lib/test-support/fake-embeddings.ts'
import { envOverride } from '../lib/test-support/env-override.ts'

const app = new Hono().route('/spaces', memoriesRouter)
let owner: Send, other: Send
let embedServer: ReturnType<typeof startFakeEmbeddings>
let restoreEnv: () => void
const now = new Date()

beforeAll(async () => {
  embedServer = startFakeEmbeddings(EMBED_DIMS)
  restoreEnv = envOverride({ EMBED_BASE_URL: embedServer.baseURL, EMBED_API_KEY: 'test', EMBED_MODEL: 'fake-embed' })
  owner = sendAs(app, await seedUser('mem-owner'))
  other = sendAs(app, await seedUser('mem-other'))
  await db.insert(spaces).values([
    { id: 'mem-s1', name: 's1', userId: 'mem-owner', createdAt: now, updatedAt: now },
    { id: 'mem-s2', name: 's2', userId: 'mem-owner', createdAt: now, updatedAt: now },
  ])
  await db.insert(uploadedFiles).values([
    { id: 'mem-f-own', userId: 'mem-owner', filename: 'own.txt', mimeType: 'text/plain', size: 1, createdAt: now },
    { id: 'mem-f-other', userId: 'mem-other', filename: 'other.txt', mimeType: 'text/plain', size: 1, createdAt: now },
  ])
})
afterAll(() => { embedServer.stop(); restoreEnv() })

beforeEach(async () => {
  await db.delete(spaceMemories).where(eq(spaceMemories.spaceId, 'mem-s1'))
  const row = { spaceId: 'mem-s1', sessionId: null, createdAt: now, updatedAt: now }
  await db.insert(spaceMemories).values([
    { ...row, id: 'mem-auto', content: 'Extracted', source: 'extraction' },
    { ...row, id: 'mem-kept', content: 'Extracted and starred', source: 'extraction', alwaysKeep: true },
    { ...row, id: 'mem-hand', content: 'Typed', source: 'manual' },
  ])
})

const ids = async () => (await db.select({ id: spaceMemories.id }).from(spaceMemories).where(eq(spaceMemories.spaceId, 'mem-s1'))).map(r => r.id).sort()
const ALL = ['mem-auto', 'mem-hand', 'mem-kept']

describe('another user\'s space', () => {
  const routes: Array<[string, string, unknown?]> = [
    ['GET', '/memories'], ['POST', '/memories', { content: 'Planted' }], ['DELETE', '/memories'],
    ['PATCH', '/memories/mem-hand', { content: 'Rewritten' }], ['DELETE', '/memories/mem-hand'],
    ['GET', '/chat-index-status'], ['POST', '/rebuild-chat-index'], ['POST', '/compact'], ['POST', '/recreate-memories'],
    ['POST', '/transform', { operation: 'summarize' }],
    ['GET', '/files'], ['POST', '/files', { fileId: 'mem-f-other' }], ['DELETE', '/files/mem-f-own'],
  ]
  for (const [method, path, body] of routes) test(`${method} ${path} is not found`, async () => {
    expect((await other(method, `/spaces/mem-s1${path}`, body)).status).toBe(404)
    expect(await ids()).toEqual(ALL)
    expect((await db.select().from(spaceMemories).where(eq(spaceMemories.id, 'mem-hand')).get())?.content).toBe('Typed')
  })
})

describe('the owner\'s space', () => {
  test('a memory is reached only through its own space', async () => {
    expect((await owner('PATCH', '/spaces/mem-s2/memories/mem-hand', { content: 'x' })).status).toBe(404)
    expect((await owner('DELETE', '/spaces/mem-s2/memories/mem-hand')).status).toBe(404)
    expect(await ids()).toEqual(ALL)
  })

  test('one memory, or all of them, can be deleted', async () => {
    expect((await owner('DELETE', '/spaces/mem-s1/memories/mem-auto')).status).toBe(200)
    expect(await ids()).toEqual(['mem-hand', 'mem-kept'])
    await owner('DELETE', '/spaces/mem-s1/memories')
    expect(await ids()).toEqual([])
  })

  test('an empty edit is refused', async () => {
    expect((await owner('PATCH', '/spaces/mem-s1/memories/mem-hand', {})).status).toBe(400)
  })

  test('recreating drops extracted memories, keeps typed and starred ones, and says when it is done', async () => {
    const events = await sseEvents(await owner('POST', '/spaces/mem-s1/recreate-memories'))
    expect(events.at(-1)).toEqual({ done: true, total: 0, errors: 0 })
    expect(await ids()).toEqual(['mem-hand', 'mem-kept'])
  })

  test('only the user\'s own resources can be added to it', async () => {
    expect((await owner('POST', '/spaces/mem-s1/files', { fileId: 'mem-f-other' })).status).toBe(404)
    expect((await owner('POST', '/spaces/mem-s1/files', { fileId: 'mem-f-own' })).status).toBe(200)
    expect((await (await owner('GET', '/spaces/mem-s1/files')).json()).map((f: { id: string }) => f.id)).toEqual(['mem-f-own'])
    await owner('DELETE', '/spaces/mem-s1/files/mem-f-own')
    expect(await db.select().from(spaceFiles).where(eq(spaceFiles.spaceId, 'mem-s1'))).toEqual([])
  })

  test('summarising a space with no resources is refused before any model call', async () => {
    expect((await owner('POST', '/spaces/mem-s1/transform', { operation: 'summarize' })).status).toBe(400)
  })
})
