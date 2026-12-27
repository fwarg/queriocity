import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { MONITOR_PROMPT_MAX } from '../../shared/limits.ts'
import { db, monitors, monitorSubscriptions, monitorRuns, users, parseSettings } from '../lib/db.ts'
import { eq, and, or, desc } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import { authMiddleware, type AppEnv } from '../middleware/auth.ts'
import { runMonitorNow, monitorRunState, computeNextRunAt } from '../lib/monitor-runner.ts'
import { COLLECTION_HOLDS_NO_CHATS, isCollection, ownsSpace } from '../lib/ownership.ts'
import { isSpaceLocked } from '../lib/space-lock.ts'
import { MONITOR_MODES } from '../lib/chat-executor.ts'
import { monitorMayUse } from '../lib/cloud-models.ts'
import { CATALOGUE_ID_RE } from '../../shared/llm-catalogue.ts'
import { epochSeconds } from '../lib/epoch.ts'
import { rateLimitByUser, chatLimiter } from '../lib/rate-limit.ts'

export const monitorsRouter = new Hono<AppEnv>()

monitorsRouter.use('*', authMiddleware)

/** Fields shared by create and update. Defaults live on the create schema only: Zod keeps a
 *  field's default after `.partial()`, so a partial PATCH would reset omitted fields to them. */
const monitorFields = {
  name: z.string().min(1).max(100),
  promptText: z.string().min(1).max(MONITOR_PROMPT_MAX),
  focusMode: z.enum(MONITOR_MODES),
  intervalMinutes: z.number().int().min(60),
  keepCount: z.number().int().min(1).max(20),
  preferredHour: z.number().int().min(0).max(23).nullable().optional(),
  timezone: z.string().nullable().optional(),
  spaceId: z.string().nullable().optional(),
  enabled: z.boolean(),
  feedSources: z.array(z.string()).nullable().optional(),
  modelId: z.string().regex(CATALOGUE_ID_RE).nullable().optional(),
}

const monitorBody = z.object({
  ...monitorFields,
  focusMode: monitorFields.focusMode.default('balanced'),
  keepCount: monitorFields.keepCount.default(3),
  enabled: monitorFields.enabled.default(true),
})

const monitorPatchBody = z.object(monitorFields).partial()

const MODEL_REFUSED = { error: 'That model cannot be used for this monitor.', code: 'monitor_model_refused' }

/** Absent rather than null in the JSON, which is what the client's optional fields expect. */
const toUnix = (d: Date | null | undefined): number | undefined => epochSeconds(d) ?? undefined

function serializeMonitor(m: typeof monitors.$inferSelect, subscribed?: boolean) {
  return {
    id: m.id,
    name: m.name,
    promptText: m.promptText,
    focusMode: m.focusMode,
    intervalMinutes: m.intervalMinutes,
    keepCount: m.keepCount,
    preferredHour: m.preferredHour ?? null,
    timezone: m.timezone ?? null,
    feedSources: m.feedSources ? JSON.parse(m.feedSources) as string[] : null,
    modelId: m.modelId,
    isGlobal: m.isGlobal,
    spaceId: m.spaceId,
    enabled: m.enabled,
    nextRunAt: toUnix(m.nextRunAt),
    lastRunAt: toUnix(m.lastRunAt),
    createdAt: epochSeconds(m.createdAt),
    ...(subscribed !== undefined ? { subscribed } : {}),
  }
}

// Admin: list all global monitors — must be before /:id
monitorsRouter.get('/global', async (c) => {
  if (c.get('userRole') !== 'admin') return c.json({ error: 'Forbidden' }, 403)

  const rows = await db.select().from(monitors)
    .where(eq(monitors.isGlobal, true))
    .orderBy(desc(monitors.createdAt))
  return c.json(rows.map(m => serializeMonitor(m)))
})

// Admin: create global monitor — must be before /:id
monitorsRouter.post('/global', zValidator('json', monitorBody), async (c) => {
  if (c.get('userRole') !== 'admin') return c.json({ error: 'Forbidden' }, 403)

  const body = c.req.valid('json')
  if (body.modelId && !await monitorMayUse(body.modelId, 'global')) return c.json(MODEL_REFUSED, 400)
  const now = new Date()
  const id = randomUUID()
  const nextRunAt = computeNextRunAt(body.intervalMinutes, body.preferredHour, body.timezone ?? null, now, true)

  await db.insert(monitors).values({
    id,
    userId: null,
    name: body.name,
    promptText: body.promptText,
    focusMode: body.focusMode,
    intervalMinutes: body.intervalMinutes,
    keepCount: body.keepCount,
    preferredHour: body.preferredHour ?? null,
    timezone: body.timezone ?? null,
    feedSources: body.feedSources?.length ? JSON.stringify(body.feedSources) : null,
    modelId: body.modelId ?? null,
    isGlobal: true,
    spaceId: null,
    enabled: body.enabled,
    nextRunAt,
    createdAt: now,
    updatedAt: now,
  })

  const row = await db.select().from(monitors).where(eq(monitors.id, id)).get()
  if (!row) return c.json({ error: 'Not found' }, 404)
  return c.json(serializeMonitor(row), 201)
})

// Admin: update global monitor — must be before /:id
monitorsRouter.patch('/global/:id', zValidator('json', monitorPatchBody), async (c) => {
  if (c.get('userRole') !== 'admin') return c.json({ error: 'Forbidden' }, 403)

  const id = c.req.param('id')
  const body = c.req.valid('json')

  const monitor = await db.select().from(monitors)
    .where(and(eq(monitors.id, id), eq(monitors.isGlobal, true))).get()
  if (!monitor) return c.json({ error: 'Not found' }, 404)
  if (body.modelId && body.modelId !== monitor.modelId && !await monitorMayUse(body.modelId, 'global')) return c.json(MODEL_REFUSED, 400)

  const now = new Date()
  const newInterval = body.intervalMinutes ?? monitor.intervalMinutes
  const newHour = body.preferredHour !== undefined ? body.preferredHour : monitor.preferredHour
  const newTz = body.timezone !== undefined ? (body.timezone ?? null) : (monitor.timezone ?? null)
  const scheduleChanged = body.intervalMinutes !== undefined || body.preferredHour !== undefined
    || newTz !== (monitor.timezone ?? null)
  const nextRunAt = scheduleChanged ? computeNextRunAt(newInterval, newHour, newTz, now, true) : undefined

  const { feedSources: fsSrcG, ...restG } = body
  await db.update(monitors).set({
    ...restG,
    timezone: newTz,
    feedSources: fsSrcG !== undefined ? (fsSrcG?.length ? JSON.stringify(fsSrcG) : null) : undefined,
    ...(nextRunAt ? { nextRunAt } : {}),
    updatedAt: now,
  }).where(eq(monitors.id, id))

  return c.json({ ok: true })
})

// Admin: delete global monitor — must be before /:id
monitorsRouter.delete('/global/:id', async (c) => {
  if (c.get('userRole') !== 'admin') return c.json({ error: 'Forbidden' }, 403)

  const id = c.req.param('id')
  const monitor = await db.select().from(monitors)
    .where(and(eq(monitors.id, id), eq(monitors.isGlobal, true))).get()
  if (!monitor) return c.json({ error: 'Not found' }, 404)

  await db.delete(monitors).where(eq(monitors.id, id))
  return c.json({ ok: true })
})

// List user's own monitors + subscribed global monitors
monitorsRouter.get('/', async (c) => {
  const userId = c.get('userId')

  const ownMonitors = await db.select().from(monitors)
    .where(eq(monitors.userId, userId))
    .orderBy(desc(monitors.createdAt))

  const subscribedRows = await db.select({ monitorId: monitorSubscriptions.monitorId })
    .from(monitorSubscriptions)
    .where(eq(monitorSubscriptions.userId, userId))
  const subscribedIds = subscribedRows.map(r => r.monitorId)

  const globalMonitors = subscribedIds.length > 0
    ? await db.select().from(monitors).where(
        and(eq(monitors.isGlobal, true), or(...subscribedIds.map(id => eq(monitors.id, id))))
      )
    : []

  const result = [
    ...ownMonitors.map(m => ({ ...serializeMonitor(m), ...monitorRunState(m.id, userId) })),
    ...globalMonitors.map(m => ({ ...serializeMonitor(m, true), ...monitorRunState(m.id, userId) })),
  ]
  return c.json(result)
})

// Create private monitor
monitorsRouter.post('/', zValidator('json', monitorBody), async (c) => {
  const userId = c.get('userId')
  const body = c.req.valid('json')
  if (body.spaceId && !await ownsSpace(body.spaceId, userId)) return c.json({ error: 'Space not found' }, 404)
  // A monitor writes its runs into the space as chats, which a collection has no room for.
  if (body.spaceId && await isCollection(body.spaceId)) return c.json({ error: COLLECTION_HOLDS_NO_CHATS }, 400)
  // A monitor is a scheduled web-research run, which is the one thing a locked space exists to
  // prevent. Refused rather than silently run without tools, which would produce empty digests.
  if (body.spaceId && await isSpaceLocked(body.spaceId)) {
    return c.json({ error: 'Monitors cannot be assigned to a locked space — they run web searches on a schedule.' }, 409)
  }
  if (body.modelId && !await monitorMayUse(body.modelId, { userId })) return c.json(MODEL_REFUSED, 400)
  const now = new Date()
  const id = randomUUID()
  const userRow = await db.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).get()
  const userTz = parseSettings(userRow?.settings ?? '{}').timezone || null
  const tz = body.timezone !== undefined ? (body.timezone ?? null) : userTz
  const nextRunAt = computeNextRunAt(body.intervalMinutes, body.preferredHour, tz, now, true)

  await db.insert(monitors).values({
    id,
    userId,
    name: body.name,
    promptText: body.promptText,
    focusMode: body.focusMode,
    intervalMinutes: body.intervalMinutes,
    keepCount: body.keepCount,
    preferredHour: body.preferredHour ?? null,
    timezone: tz,
    feedSources: body.feedSources?.length ? JSON.stringify(body.feedSources) : null,
    modelId: body.modelId ?? null,
    isGlobal: false,
    spaceId: body.spaceId ?? null,
    enabled: body.enabled,
    nextRunAt,
    createdAt: now,
    updatedAt: now,
  })

  const row = await db.select().from(monitors).where(eq(monitors.id, id)).get()
  if (!row) return c.json({ error: 'Not found' }, 404)
  return c.json(serializeMonitor(row), 201)
})

// Update own monitor
monitorsRouter.patch('/:id', zValidator('json', monitorPatchBody), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const body = c.req.valid('json')

  const monitor = await db.select().from(monitors)
    .where(and(eq(monitors.id, id), eq(monitors.userId, userId))).get()
  if (!monitor) return c.json({ error: 'Not found' }, 404)
  if (body.spaceId && !await ownsSpace(body.spaceId, userId)) return c.json({ error: 'Space not found' }, 404)
  // A monitor writes its runs into the space as chats, which a collection has no room for.
  if (body.spaceId && await isCollection(body.spaceId)) return c.json({ error: COLLECTION_HOLDS_NO_CHATS }, 400)
  // A monitor is a scheduled web-research run, which is the one thing a locked space exists to
  // prevent. Refused rather than silently run without tools, which would produce empty digests.
  if (body.spaceId && await isSpaceLocked(body.spaceId)) {
    return c.json({ error: 'Monitors cannot be assigned to a locked space — they run web searches on a schedule.' }, 409)
  }
  // An unchanged model is not checked again: a spent budget must not block other edits.
  if (body.modelId && body.modelId !== monitor.modelId && !await monitorMayUse(body.modelId, { userId })) return c.json(MODEL_REFUSED, 400)

  const now = new Date()
  const newInterval = body.intervalMinutes ?? monitor.intervalMinutes
  const newHour = body.preferredHour !== undefined ? body.preferredHour : monitor.preferredHour
  const newTz = body.timezone !== undefined ? (body.timezone ?? null) : (monitor.timezone ?? null)
  const scheduleChanged = body.intervalMinutes !== undefined || body.preferredHour !== undefined
    || newTz !== (monitor.timezone ?? null)
  const nextRunAt = scheduleChanged
    ? computeNextRunAt(newInterval, newHour, newTz, now, true)
    : undefined

  const { feedSources: fsSrc, spaceId: spSrc, ...rest } = body
  await db.update(monitors).set({
    ...rest,
    timezone: newTz,
    spaceId: spSrc !== undefined ? (spSrc ?? null) : undefined,
    feedSources: fsSrc !== undefined ? (fsSrc?.length ? JSON.stringify(fsSrc) : null) : undefined,
    ...(nextRunAt ? { nextRunAt } : {}),
    updatedAt: now,
  }).where(eq(monitors.id, id))

  return c.json({ ok: true })
})

// Delete own monitor
monitorsRouter.delete('/:id', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const monitor = await db.select().from(monitors)
    .where(and(eq(monitors.id, id), eq(monitors.userId, userId))).get()
  if (!monitor) return c.json({ error: 'Not found' }, 404)

  await db.delete(monitors).where(eq(monitors.id, id))
  return c.json({ ok: true })
})

// Start a run now, in the background; the list reports when it is done
monitorsRouter.post('/:id/run', rateLimitByUser(chatLimiter, 'monitor-run'), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const monitor = await db.select().from(monitors).where(eq(monitors.id, id)).get()
  if (!monitor) return c.json({ error: 'Not found' }, 404)

  if (!monitor.isGlobal && monitor.userId !== userId) return c.json({ error: 'Not found' }, 404)
  if (monitor.isGlobal) {
    const sub = await db.select().from(monitorSubscriptions)
      .where(and(eq(monitorSubscriptions.monitorId, id), eq(monitorSubscriptions.userId, userId))).get()
    if (!sub) return c.json({ error: 'Not subscribed' }, 403)
  }

  if (!await runMonitorNow(monitor, userId)) return c.json({ error: 'Not run: the monitor\'s space is locked, and a monitor searches the web.', code: 'monitor_space_locked' }, 409)
  return c.json({ ok: true }, 202)
})

// List runs for a monitor (current user's runs)
monitorsRouter.get('/:id/runs', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const monitor = await db.select().from(monitors).where(eq(monitors.id, id)).get()
  if (!monitor) return c.json({ error: 'Not found' }, 404)
  if (!monitor.isGlobal && monitor.userId !== userId) return c.json({ error: 'Not found' }, 404)

  const runs = await db.select().from(monitorRuns)
    .where(and(eq(monitorRuns.monitorId, id), eq(monitorRuns.userId, userId)))
    .orderBy(desc(monitorRuns.runAt))

  return c.json(runs.map(r => ({
    id: r.id,
    monitorId: r.monitorId,
    sessionId: r.sessionId,
    runAt: epochSeconds(r.runAt as Date),
  })))
})

// Subscribe to a global monitor
monitorsRouter.post('/:id/subscribe', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const monitor = await db.select().from(monitors).where(eq(monitors.id, id)).get()
  if (!monitor || !monitor.isGlobal) return c.json({ error: 'Not found' }, 404)

  await db.insert(monitorSubscriptions).values({ monitorId: id, userId })
    .onConflictDoNothing()
  return c.json({ ok: true })
})

// Unsubscribe from a global monitor
monitorsRouter.delete('/:id/subscribe', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  await db.delete(monitorSubscriptions)
    .where(and(eq(monitorSubscriptions.monitorId, id), eq(monitorSubscriptions.userId, userId)))
  return c.json({ ok: true })
})
