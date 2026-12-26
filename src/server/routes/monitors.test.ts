/** Who may see, change and run a monitor, and what "Run now" answers. */
import '../lib/test-support/test-env.ts'

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, spaces, monitors } from '../lib/db.ts'
import { monitorsRouter } from './monitors.ts'
import { seedUser, sendAs, type Send } from '../lib/test-support/test-user.ts'
import { envOverride } from '../lib/test-support/env-override.ts'
import { startFakeOpenAI } from '../lib/test-support/fake-openai.ts'
import { startFakeSearxng } from '../lib/test-support/fake-searxng.ts'

const app = new Hono().route('/monitors', monitorsRouter)
const BODY = { name: 'News', promptText: 'What changed?', intervalMinutes: 1440 }

let owner: Send, other: Send, admin: Send
let model: ReturnType<typeof startFakeOpenAI>
let searxng: ReturnType<typeof startFakeSearxng>
let restoreEnv: () => void

beforeAll(async () => {
  owner = sendAs(app, await seedUser('mon-owner'))
  other = sendAs(app, await seedUser('mon-other'))
  admin = sendAs(app, await seedUser('mon-admin', 'admin'))
  const now = new Date()
  await db.insert(spaces).values([
    { id: 'mon-open', name: 'open', userId: 'mon-owner', createdAt: now, updatedAt: now },
    { id: 'mon-locked', name: 'locked', userId: 'mon-owner', offline: true, createdAt: now, updatedAt: now },
  ])
  model = startFakeOpenAI([{ text: ['News.'], delayMs: 100 }])
  searxng = startFakeSearxng()
  restoreEnv = envOverride({ CHAT_BASE_URL: model.baseURL, CHAT_API_KEY: 'test', CHAT_MODEL: 'fake', SEARXNG_URL: searxng.url, SPEJAREN_URL: '', SEARCH_API_PROVIDER: '', RERANK_MODEL: '' })
})
afterAll(() => { restoreEnv(); model.stop(); searxng.stop() })

const created = async (send: Send, path = '/monitors', extra = {}) => {
  const res = await send('POST', path, { ...BODY, ...extra })
  expect(res.status).toBe(201)
  return (await res.json()) as { id: string; nextRunAt: number }
}
const listed = async (send: Send, id: string) =>
  ((await (await send('GET', '/monitors')).json()) as Array<Record<string, unknown>>).find(m => m.id === id)
const stored = (id: string) => db.select().from(monitors).where(eq(monitors.id, id)).get()

describe('a private monitor', () => {
  test('is scheduled on creation and listed for its owner only', async () => {
    const { id, nextRunAt } = await created(owner)
    expect(nextRunAt).toBeGreaterThan(Date.now() / 1000)
    expect(await listed(owner, id)).toMatchObject({ name: 'News', running: false, runFailed: false })
    expect(await listed(other, id)).toBeUndefined()
  })

  test('cannot be changed, deleted, run or read by anyone else, an admin included', async () => {
    const { id } = await created(owner)
    for (const send of [other, admin]) {
      expect((await send('PATCH', `/monitors/${id}`, { name: 'Mine now' })).status).toBe(404)
      expect((await send('DELETE', `/monitors/${id}`)).status).toBe(404)
      expect((await send('POST', `/monitors/${id}/run`)).status).toBe(404)
      expect((await send('GET', `/monitors/${id}/runs`)).status).toBe(404)
      expect((await send('POST', `/monitors/${id}/subscribe`)).status).toBe(404)
    }
    // The admin routes reach global monitors only.
    expect((await admin('PATCH', `/monitors/global/${id}`, { name: 'Mine now' })).status).toBe(404)
    expect((await admin('DELETE', `/monitors/global/${id}`)).status).toBe(404)
    expect((await stored(id))?.name).toBe('News')
  })

  test('is edited and deleted by its owner; only a schedule change moves the next run', async () => {
    const { id, nextRunAt } = await created(owner)
    await owner('PATCH', `/monitors/${id}`, { name: 'Renamed' })
    expect(await listed(owner, id)).toMatchObject({ name: 'Renamed', nextRunAt })
    await owner('PATCH', `/monitors/${id}`, { intervalMinutes: 60 })
    expect((await listed(owner, id))?.nextRunAt).toBeLessThan(nextRunAt)
    expect((await owner('DELETE', `/monitors/${id}`)).status).toBe(200)
    expect(await stored(id)).toBeUndefined()
  })

  test('runs at most hourly', async () => {
    expect((await owner('POST', '/monitors', { ...BODY, intervalMinutes: 59 })).status).toBe(400)
  })

  test('is not put in a locked space or in someone else\'s', async () => {
    expect((await other('POST', '/monitors', { ...BODY, spaceId: 'mon-open' })).status).toBe(404)
    expect((await owner('POST', '/monitors', { ...BODY, spaceId: 'mon-locked' })).status).toBe(409)
    const { id } = await created(owner, '/monitors', { spaceId: 'mon-open' })
    expect((await owner('PATCH', `/monitors/${id}`, { spaceId: 'mon-locked' })).status).toBe(409)
    expect((await stored(id))?.spaceId).toBe('mon-open')
  })
})

describe('a global monitor', () => {
  test('is managed by admins only', async () => {
    const { id } = await created(admin, '/monitors/global')
    expect((await owner('GET', '/monitors/global')).status).toBe(403)
    expect((await owner('POST', '/monitors/global', BODY)).status).toBe(403)
    expect((await owner('PATCH', `/monitors/global/${id}`, { name: 'x' })).status).toBe(403)
    expect((await owner('DELETE', `/monitors/global/${id}`)).status).toBe(403)
    expect((await admin('PATCH', `/monitors/global/${id}`, { name: 'Shared' })).status).toBe(200)
    expect((await stored(id))?.name).toBe('Shared')
    expect((await admin('DELETE', `/monitors/global/${id}`)).status).toBe(200)
  })

  test('is listed and run by subscribers, who still cannot change it', async () => {
    const { id } = await created(admin, '/monitors/global')
    expect((await owner('POST', `/monitors/${id}/run`)).status).toBe(403)
    await owner('POST', `/monitors/${id}/subscribe`)
    expect(await listed(owner, id)).toMatchObject({ subscribed: true })
    expect(await listed(other, id)).toBeUndefined()
    expect((await owner('PATCH', `/monitors/${id}`, { name: 'x' })).status).toBe(404)
    expect((await owner('DELETE', `/monitors/${id}`)).status).toBe(404)
    await owner('DELETE', `/monitors/${id}/subscribe`)
    expect(await listed(owner, id)).toBeUndefined()
  })
})

describe('"Run now"', () => {
  const finished = async (send: Send, id: string) => {
    for (let i = 0; i < 200; i++) {
      const row = await listed(send, id)
      if (!row?.running) return row
      await Bun.sleep(20)
    }
    throw new Error('the run did not finish')
  }

  test('answers before the run is done; the list tells when it is', async () => {
    const { id } = await created(owner)
    expect((await owner('POST', `/monitors/${id}/run`)).status).toBe(202)
    expect(await listed(owner, id)).toMatchObject({ running: true })
    expect(await finished(owner, id)).toMatchObject({ runFailed: false, lastRunAt: expect.any(Number) })
    expect(await (await owner('GET', `/monitors/${id}/runs`)).json()).toHaveLength(1)
  })

  test('of a global monitor is seen by the user who ran it only', async () => {
    const { id } = await created(admin, '/monitors/global')
    await owner('POST', `/monitors/${id}/subscribe`)
    await other('POST', `/monitors/${id}/subscribe`)
    await owner('POST', `/monitors/${id}/run`)
    expect(await listed(other, id)).toMatchObject({ running: false })
    await finished(owner, id)
    expect(await (await owner('GET', `/monitors/${id}/runs`)).json()).toHaveLength(1)
    expect(await (await other('GET', `/monitors/${id}/runs`)).json()).toEqual([])
  })

  test('is refused once the monitor\'s space is locked', async () => {
    const { id } = await created(owner, '/monitors', { spaceId: 'mon-open' })
    await db.update(monitors).set({ spaceId: 'mon-locked' }).where(eq(monitors.id, id))
    const res = await owner('POST', `/monitors/${id}/run`)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('monitor_space_locked')
  })
})
