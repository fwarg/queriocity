import { db, monitors, monitorSubscriptions, monitorRuns, chatSessions, messages, users, parseSettings } from './db.ts'
import { eq, and, lte, desc } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import { executeChatAndSave } from './chat-executor.ts'
import { contextLimitChars } from './context-limits.ts'
import { resolveMonitorModels } from './cloud-models.ts'
import { fetchSelectedFeeds, maxArticleAgeDays } from './rss.ts'
import { isSpaceLocked } from './space-lock.ts'
import type { SearchResult } from './search/index.ts'
import { log } from './log.ts'
import { deindexSession } from './chat-indexer.ts'
import { deleteSessionImages } from './image-store.ts'

/** Convert a preferred hour in a given IANA timezone on the same calendar day as `near` to UTC. */
function localHourToUTC(hour: number, tz: string, near: Date): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(near)
  const part = (type: Intl.DateTimeFormatPartTypes) => {
    const found = parts.find(p => p.type === type)
    if (!found) throw new Error(`no ${type} in the date for ${tz}`)
    return +found.value
  }
  const y = part('year'), mo = part('month'), d = part('day')
  const asUTC = new Date(Date.UTC(y, mo - 1, d, hour, 0, 0))
  const actualHour = +new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour: 'numeric', hour12: false, hourCycle: 'h23',
  }).format(asUTC)
  // Wrapped into (-12, 12]: `actualHour - hour` is a difference between two clock readings, so an
  // offset that crosses midnight reads as ±24 hours of correction rather than the couple of hours
  // it is. Unwrapped, hour=23 in UTC+2 landed on the following day.
  let diff = actualHour - hour
  if (diff > 12) diff -= 24
  else if (diff < -12) diff += 24
  return new Date(asUTC.getTime() - diff * 3600_000)
}

/** Compute the next scheduled run time, optionally snapping to a preferred hour in a timezone. */
export function computeNextRunAt(
  intervalMinutes: number,
  preferredHour: number | null | undefined,
  timezone: string | null | undefined,
  now: Date,
  initial = false,
): Date {
  const nominalNext = new Date(now.getTime() + intervalMinutes * 60_000)
  if (preferredHour == null || intervalMinutes < 1440) return nominalNext
  const tz = timezone || 'UTC'
  // For initial creation, find the next occurrence from now.
  // For post-run rescheduling, allow ±12h slack so we stay close to the interval cadence.
  const earliest = initial ? now : new Date(nominalNext.getTime() - 12 * 3600_000)
  for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
    const probe = new Date(earliest.getTime() + dayOffset * 86400_000)
    const candidate = localHourToUTC(preferredHour, tz, probe)
    if (candidate >= earliest) return candidate
  }
  return nominalNext
}

let running = false

export async function runDueMonitors(): Promise<void> {
  if (running) return
  running = true
  try {
    const now = new Date()
    const due = await db.select().from(monitors)
      .where(and(eq(monitors.enabled, true), lte(monitors.nextRunAt, now)))

    for (const monitor of due) {
      try {
        let userIds: string[]
        if (monitor.isGlobal) {
          const subs = await db.select({ userId: monitorSubscriptions.userId })
            .from(monitorSubscriptions).where(eq(monitorSubscriptions.monitorId, monitor.id))
          userIds = subs.map(s => s.userId)
        } else {
          userIds = monitor.userId ? [monitor.userId] : []
        }

        let ran = false
        for (const userId of userIds) {
          try {
            if (await trackedRun(monitor, userId)) ran = true
          } catch (e) {
            log.error(`[monitor] run failed for monitor=${monitor.id} user=${userId}:`, e)
          }
        }

        // Rescheduled either way, so a skipped monitor is not retried every tick; only a run that
        // happened moves "last run", so a skipped one does not look fresh.
        const nextRunAt = computeNextRunAt(monitor.intervalMinutes, monitor.preferredHour, monitor.timezone, now)
        log.info(`  [monitor] "${monitor.name}" next run scheduled for ${nextRunAt.toISOString()}`)
        await db.update(monitors).set({ nextRunAt, ...(ran ? { lastRunAt: now } : {}), updatedAt: now }).where(eq(monitors.id, monitor.id))
      } catch (e) {
        log.error(`[monitor] processing failed for monitor=${monitor.id}:`, e)
      }
    }
  } finally {
    running = false
  }
}

/** Starts a run without waiting for it; its outcome is read from `monitorRunState`. False when the
 *  monitor's space is locked and nothing was started. */
export async function runMonitorNow(
  monitor: typeof monitors.$inferSelect,
  userId: string,
): Promise<boolean> {
  if (await isSpaceLocked(monitor.spaceId)) return false
  trackedRun(monitor, userId).catch(e => log.error(`[monitor] run failed for monitor=${monitor.id} user=${userId}:`, e))
  return true
}

// In memory: the server is a single process (README "Hard requirements"), and a restart ends its runs.
const activeRuns = new Map<string, Promise<boolean>>()
const failedRuns = new Set<string>()
const runKey = (monitorId: string, userId: string) => `${monitorId}:${userId}`

/** Whether a run is under way for this user, and whether the latest one since startup failed. */
export function monitorRunState(monitorId: string, userId: string): { running: boolean; runFailed: boolean } {
  const key = runKey(monitorId, userId)
  return { running: activeRuns.has(key), runFailed: failedRuns.has(key) }
}

/** Runs the monitor, or joins the run already under way for this user. */
function trackedRun(monitor: typeof monitors.$inferSelect, userId: string): Promise<boolean> {
  const key = runKey(monitor.id, userId)
  const active = activeRuns.get(key)
  if (active) return active
  failedRuns.delete(key)
  const run = runMonitorForUser(monitor, userId)
    .catch(e => { failedRuns.add(key); throw e })
    .finally(() => activeRuns.delete(key))
  activeRuns.set(key, run)
  return run
}

/** False when skipped because the monitor's space is locked. */
async function runMonitorForUser(
  monitor: typeof monitors.$inferSelect,
  userId: string,
): Promise<boolean> {
  // Both routes that assign a space refuse a locked one, and locking now refuses a space holding
  // monitors — but a monitor assigned before either guard existed would still run here, and the
  // executor passes no `locked` to the researcher. Checked at the point of use, where it is the
  // last thing standing between a scheduled web search and a locked space.
  if (await isSpaceLocked(monitor.spaceId)) {
    log.warn(`  [monitor] skipped "${monitor.name}" — space ${monitor.spaceId} is locked`)
    return false
  }

  log.info(`  [monitor] running "${monitor.name}" for user=${userId}`)
  const sessionId = randomUUID()

  const userRow = await db.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).get()
  const resolved = await resolveMonitorModels(monitor, userId, parseSettings(userRow?.settings ?? '{}').cloudAcknowledged === true)
  if (resolved.fallback) log.warn(`  [monitor] "${monitor.name}" runs on the default model instead of ${monitor.modelId}: ${resolved.fallback.reason}`)

  let feedItems: SearchResult[] | undefined
  if (monitor.feedSources) {
    const selectedNames = JSON.parse(monitor.feedSources) as string[]
    if (selectedNames.length > 0) {
      const charsBudget = await contextLimitChars('rss', resolved.models.chat.contextTokens)
      log.info(`  [monitor] fetching ${selectedNames.length} RSS feeds, up to ${charsBudget} chars for ${resolved.models.chat.model}`)
      feedItems = await fetchSelectedFeeds(selectedNames, charsBudget, maxArticleAgeDays(monitor.intervalMinutes))
      log.info(`  [monitor] got ${feedItems.length} feed items total`)
    }
  }

  await executeChatAndSave({
    sessionId,
    userId,
    title: monitor.name,
    promptText: monitor.promptText,
    // Anything else, including a flash monitor saved before flash was withdrawn, runs as balanced.
    focusMode: monitor.focusMode === 'thorough' ? 'thorough' : 'balanced',
    spaceId: monitor.spaceId ?? undefined,
    feedItems,
    resolved,
  })

  const now = new Date()
  await db.insert(monitorRuns).values({
    id: randomUUID(),
    monitorId: monitor.id,
    userId,
    sessionId,
    runAt: now,
  })
  await db.update(monitors).set({ lastRunAt: now, updatedAt: now }).where(eq(monitors.id, monitor.id))

  await pruneRuns(monitor.id, userId, monitor.keepCount)
  return true
}

async function pruneRuns(monitorId: string, userId: string, keepCount: number): Promise<void> {
  const runs = await db.select({ id: monitorRuns.id, sessionId: monitorRuns.sessionId })
    .from(monitorRuns)
    .where(and(eq(monitorRuns.monitorId, monitorId), eq(monitorRuns.userId, userId)))
    .orderBy(desc(monitorRuns.runAt))

  if (runs.length <= keepCount) return

  const toDelete = runs.slice(keepCount)
  for (const run of toDelete) {
    const msgs = await db.select({ content: messages.content }).from(messages).where(eq(messages.sessionId, run.sessionId))
    if (msgs.length > 2) {
      // User added follow-ups — keep the session (it becomes a regular chat) but drop the run record
      await db.delete(monitorRuns).where(eq(monitorRuns.id, run.id))
    } else {
      deindexSession(run.sessionId)
      await db.delete(monitorRuns).where(eq(monitorRuns.id, run.id))
      await db.delete(chatSessions).where(eq(chatSessions.id, run.sessionId))
      await deleteSessionImages(msgs.map(m => m.content)).catch(e => log.error('[image] cleanup failed:', e))
    }
  }
}
