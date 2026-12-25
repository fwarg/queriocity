/** A monitor whose space is locked must not run, and must not look as if it had. */
import './test-support/test-env.ts'
import { describe, expect, test, beforeAll } from 'bun:test'
import { eq } from 'drizzle-orm'
import { db, users, spaces, monitors, monitorRuns } from './db.ts'
import { envOverride } from './test-support/env-override.ts'
import { startFakeOpenAI } from './test-support/fake-openai.ts'
import { startFakeSearxng } from './test-support/fake-searxng.ts'
import { runDueMonitors, runMonitorNow, monitorRunState } from './monitor-runner.ts'

const USER = 'u-monitor-run'
const SPACE = 'monitor-run-locked'
const MONITOR = 'monitor-run-1'

beforeAll(async () => {
  const now = new Date()
  await db.insert(users).values({ id: USER, email: `${USER}@test.invalid`, createdAt: now, updatedAt: now })
  await db.insert(spaces).values({ id: SPACE, name: 'locked', userId: USER, offline: true, createdAt: now, updatedAt: now })
  await db.insert(monitors).values({
    id: MONITOR, userId: USER, name: 'm', promptText: 'what changed?', intervalMinutes: 1440,
    spaceId: SPACE, nextRunAt: new Date(now.getTime() - 60_000), createdAt: now, updatedAt: now,
  })
})

describe('a monitor in a locked space', () => {
  test('is rescheduled by the scheduler but keeps no last run', async () => {
    await runDueMonitors()
    const row = await db.select().from(monitors).where(eq(monitors.id, MONITOR)).get()
    expect(row?.lastRunAt).toBeNull()
    expect(row!.nextRunAt!.getTime()).toBeGreaterThan(Date.now())
    expect(await db.select().from(monitorRuns).where(eq(monitorRuns.monitorId, MONITOR))).toEqual([])
  })

  test('"Run now" reports that it did not run', async () => {
    const monitor = (await db.select().from(monitors).where(eq(monitors.id, MONITOR)).get())!
    expect(await runMonitorNow(monitor, USER)).toBe(false)
  })
})

describe('"Run now"', () => {
  const add = async (id: string, extra: Partial<typeof monitors.$inferInsert> = {}) => {
    const now = new Date()
    await db.insert(monitors).values({ id, userId: USER, name: id, promptText: 'what changed?', intervalMinutes: 1440, createdAt: now, updatedAt: now, ...extra })
    return (await db.select().from(monitors).where(eq(monitors.id, id)).get())!
  }
  const finished = async (id: string) => {
    for (let i = 0; i < 200 && monitorRunState(id, USER).running; i++) await Bun.sleep(20)
    return monitorRunState(id, USER)
  }

  test('returns while the run goes on, and a second press joins it', async () => {
    const model = startFakeOpenAI([{ text: ['News.'], delayMs: 200 }])
    const searxng = startFakeSearxng()
    const restore = envOverride({ CHAT_BASE_URL: model.baseURL, CHAT_API_KEY: 'test', CHAT_MODEL: 'fake', SEARXNG_URL: searxng.url, SPEJAREN_URL: '', SEARCH_API_PROVIDER: '', RERANK_MODEL: '' })
    try {
      const monitor = await add('monitor-now')
      expect(await runMonitorNow(monitor, USER)).toBe(true)
      expect(monitorRunState('monitor-now', USER)).toEqual({ running: true, runFailed: false })
      expect(monitorRunState('monitor-now', 'someone-else').running).toBe(false)
      await runMonitorNow(monitor, USER)
      expect(await finished('monitor-now')).toEqual({ running: false, runFailed: false })
      expect(await db.select().from(monitorRuns).where(eq(monitorRuns.monitorId, 'monitor-now'))).toHaveLength(1)
    } finally {
      restore(); model.stop(); searxng.stop()
    }
  })

  test('a failed run is reported', async () => {
    await runMonitorNow(await add('monitor-fails', { feedSources: 'not json' }), USER)
    expect(await finished('monitor-fails')).toEqual({ running: false, runFailed: true })
  })
})
