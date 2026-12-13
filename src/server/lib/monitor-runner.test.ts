/** A monitor whose space is locked must not run, and must not look as if it had. */
import { describe, expect, test, beforeAll } from 'bun:test'
import { eq } from 'drizzle-orm'
import { db, users, spaces, monitors, monitorRuns } from './db.ts'
import { runDueMonitors, runMonitorNow } from './monitor-runner.ts'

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
