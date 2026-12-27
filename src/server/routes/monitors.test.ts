/** Who may see, change and run a monitor, and what "Run now" answers. */
import '../lib/test-support/test-env.ts'

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, spaces, monitors, messages, users, setAppSetting } from '../lib/db.ts'
import { CATALOGUE_SETTING, saveCatalogue } from '../lib/llm-catalogue.ts'
import { setLlmAccess, userSpend, recordLlmUsage } from '../lib/llm-usage.ts'
import type { CloudModel, CloudProvider } from '../../shared/llm-catalogue.ts'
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

  test('a partial edit keeps omitted fields and honors an explicit timezone', async () => {
    const { id } = await created(owner, '/monitors', {
      focusMode: 'thorough', keepCount: 5, preferredHour: 8, timezone: 'UTC',
    })
    expect((await owner('PATCH', `/monitors/${id}`, { name: 'Renamed' })).status).toBe(200)
    expect(await stored(id)).toMatchObject({
      name: 'Renamed', focusMode: 'thorough', keepCount: 5, enabled: true, timezone: 'UTC',
    })
    expect((await owner('PATCH', `/monitors/${id}`, { timezone: 'Europe/Stockholm' })).status).toBe(200)
    expect((await stored(id))?.timezone).toBe('Europe/Stockholm')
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

describe('a monitor\'s model', () => {
  let picked: ReturnType<typeof startFakeOpenAI>
  let restoreKey: () => void
  beforeAll(async () => {
    picked = startFakeOpenAI([{ text: ['Picked news.'], usage: { prompt_tokens: 1000, completion_tokens: 100 } }])
    restoreKey = envOverride({ MONTEST_API_KEY: 'k' })
    const provider = (id: string, kind: CloudProvider['kind']): CloudProvider =>
      ({ id, label: id, kind, baseURL: picked.baseURL, apiKeyEnv: 'MONTEST_API_KEY', currency: 'EUR', monthlyCap: 0, enabled: true })
    const entry = (id: string, providerId: string, role: CloudModel['role'] = 'chat'): CloudModel =>
      ({ id, providerId, model: `${id}-name`, label: id, role, contextTokens: 32768, maxOutputTokens: 2000, priceIn: 1, priceOut: 1, enabled: true })
    await saveCatalogue({
      providers: [provider('mon-cloud', 'cloud'), provider('mon-lan', 'local')],
      models: [entry('sky', 'mon-cloud'), entry('big', 'mon-lan'), entry('thinker', 'mon-lan', 'thinking')],
    })
    setLlmAccess('mon-owner', { cloudEnabled: true, budgets: { 'mon-cloud': 1, 'mon-lan': 0 } })
    await db.update(users).set({ settings: JSON.stringify({ cloudAcknowledged: true }) }).where(eq(users.id, 'mon-owner'))
  })
  afterAll(async () => { picked.stop(); restoreKey(); await setAppSetting(CATALOGUE_SETTING, '') })

  /** Runs a monitor to the end and returns the model stored with its answer. */
  async function runToEnd(send: Send, id: string) {
    const runs = async () => (await (await send('GET', `/monitors/${id}/runs`)).json()) as Array<{ sessionId: string }>
    const earlier = new Set((await runs()).map(r => r.sessionId))
    expect((await send('POST', `/monitors/${id}/run`)).status).toBe(202)
    while ((await listed(send, id))?.running) await Bun.sleep(10)
    // Told apart by id: two runs within a second share a timestamp.
    const run = (await runs()).find(r => !earlier.has(r.sessionId))!
    const rows = await db.select().from(messages).where(eq(messages.sessionId, run.sessionId)).all()
    return JSON.parse(rows.find(r => r.role === 'assistant')!.model!) as Record<string, unknown>
  }

  test('may be one its owner can pick, not one they cannot, and not a thinking model', async () => {
    const { id } = await created(owner, '/monitors', { modelId: 'sky' })
    expect((await listed(owner, id))?.modelId).toBe('sky')
    for (const [send, modelId] of [[other, 'sky'], [owner, 'thinker'], [owner, 'gone']] as const) {
      expect((await send('POST', '/monitors', { ...BODY, modelId })).status).toBe(400)
    }
    expect((await owner('PATCH', `/monitors/${id}`, { modelId: 'gone' })).status).toBe(400)
    expect((await owner('PATCH', `/monitors/${id}`, { modelId: null })).status).toBe(200)
    expect((await stored(id))?.modelId).toBeNull()
  })

  test('answers the run on its owner\'s budget; once that is spent the default answers and says why', async () => {
    const { id } = await created(owner, '/monitors', { modelId: 'sky' })
    expect(await runToEnd(owner, id)).toMatchObject({ id: 'sky', kind: 'cloud', currency: 'EUR' })
    expect(userSpend('mon-owner', 'mon-cloud')).toBeCloseTo(0.0011)

    recordLlmUsage('mon-owner', 'mon-cloud', { inputTokens: 0, outputTokens: 0 }, 5)
    expect(await runToEnd(owner, id)).toMatchObject({ id: 'fake', kind: 'default', fallback: 'budget' })
    // The spent budget hides the model from the pick list, but must not block other edits.
    expect((await owner('PATCH', `/monitors/${id}`, { name: 'Renamed', modelId: 'sky' })).status).toBe(200)
  })

  test('of a global monitor is local, whoever subscribes and whatever they may pick', async () => {
    expect((await admin('POST', '/monitors/global', { ...BODY, modelId: 'sky' })).status).toBe(400)
    const { id } = await created(admin, '/monitors/global', { modelId: 'big' })
    expect((await admin('PATCH', `/monitors/global/${id}`, { modelId: 'sky' })).status).toBe(400)
    expect((await other('POST', `/monitors/${id}/subscribe`)).status).toBe(200)
    expect(await runToEnd(other, id)).toMatchObject({ id: 'big', kind: 'local' })

    // A cloud model that got in some other way is refused again at the run.
    await db.update(monitors).set({ modelId: 'sky' }).where(eq(monitors.id, id))
    expect(await runToEnd(other, id)).toMatchObject({ kind: 'default', fallback: 'unavailable' })
  })
})
