import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { setCookie } from 'hono/cookie'
import { db, users, userMemories, authCredentials, monitors, parseSettings, bumpTokenVersion } from '../lib/db.ts'
import { eq, and } from 'drizzle-orm'
import { computeNextRunAt } from '../lib/monitor-runner.ts'
import { authMiddleware, type AppEnv } from '../middleware/auth.ts'
import {
  hashPassword, verifyPassword, validatePassword, signToken, AUTH_COOKIE, COOKIE_OPTIONS,
} from '../lib/auth.ts'
import { getUserMemories, saveUserMemory, deleteUserMemory, embedMemory, suggestUserMemories } from '../lib/memory/index.ts'
import { userSettingsSchema } from '../../shared/user-settings.ts'
import { rateLimitByUser, suggestLimiter } from '../lib/rate-limit.ts'
import { sseResponse } from '../lib/sse.ts'
import { log } from '../lib/log.ts'

export const usersRouter = new Hono<AppEnv>()

usersRouter.use('*', authMiddleware)

usersRouter.post('/password', zValidator('json', z.object({
  currentPassword: z.string(),
  newPassword: z.string(),
})), async (c) => {
  const userId = c.get('userId')
  const { currentPassword, newPassword } = c.req.valid('json')

  const pwError = validatePassword(newPassword)
  if (pwError) return c.json({ error: pwError }, 400)

  const cred = await db.select().from(authCredentials).where(eq(authCredentials.userId, userId)).get()
  if (!cred) return c.json({ error: 'No credentials for this account', code: 'no_credentials' }, 400)
  if (!await verifyPassword(currentPassword, cred.passwordHash)) {
    return c.json({ error: 'Current password is incorrect', code: 'wrong_password' }, 401)
  }

  await db.update(authCredentials)
    .set({ passwordHash: await hashPassword(newPassword), mustChangePassword: false })
    .where(eq(authCredentials.userId, userId))

  // Invalidate every session, then re-issue a cookie for this one — so a stolen token dies
  // with the old password while the user changing it stays logged in.
  await bumpTokenVersion(userId)
  const user = await db.select().from(users).where(eq(users.id, userId)).get()
  if (user) {
    const token = await signToken({
      userId, email: user.email, role: user.role as 'user' | 'admin', tokenVersion: user.tokenVersion,
    })
    setCookie(c, AUTH_COOKIE, token, COOKIE_OPTIONS)
  }
  log.info(`  [auth] password changed for user ${userId}`)
  return c.json({ ok: true })
})

usersRouter.get('/settings', async (c) => {
  const user = await db.select({ settings: users.settings }).from(users)
    .where(eq(users.id, c.get('userId'))).get()
  if (!user) return c.json({ error: 'User not found' }, 404)
  return c.json(parseSettings(user.settings))
})

usersRouter.patch('/settings', zValidator('json', userSettingsSchema), async (c) => {
  const userId = c.get('userId')
  const updates = c.req.valid('json')
  const user = await db.select({ settings: users.settings }).from(users)
    .where(eq(users.id, userId)).get()
  if (!user) return c.json({ error: 'User not found' }, 404)
  const before = parseSettings(user.settings)
  const merged = { ...before, ...updates }
  const now = new Date()
  await db.update(users)
    .set({ settings: JSON.stringify(merged), updatedAt: now })
    .where(eq(users.id, userId))

  // Private monitors follow the user's timezone by default. A move must reschedule those that
  // still carry the old inherited value; an explicitly chosen monitor timezone is left alone.
  const oldTz = before.timezone || null
  const newTz = merged.timezone || null
  if (oldTz !== newTz) {
    const own = await db.select().from(monitors)
      .where(and(eq(monitors.userId, userId), eq(monitors.isGlobal, false)))
    for (const m of own) {
      if ((m.timezone || null) !== oldTz) continue
      const nextRunAt = m.preferredHour != null && m.intervalMinutes >= 1440
        ? computeNextRunAt(m.intervalMinutes, m.preferredHour, newTz, now, true)
        : undefined
      await db.update(monitors).set({
        timezone: newTz,
        ...(nextRunAt ? { nextRunAt } : {}),
        updatedAt: now,
      }).where(eq(monitors.id, m.id))
    }
  }
  return c.json(merged)
})

// --- User-level memory ---
// Scoped entirely by the authenticated user id; there is no cross-user read path, and admin
// routes deliberately do not expose these.

usersRouter.get('/memories', async (c) => {
  return c.json({ memories: await getUserMemories(c.get('userId')) })
})

usersRouter.post('/memories', zValidator('json', z.object({
  content: z.string().min(1).max(500),
})), async (c) => {
  const userId = c.get('userId')
  const id = await saveUserMemory(userId, c.req.valid('json').content, 'manual')
  const memory = await db.select().from(userMemories).where(eq(userMemories.id, id)).get()
  return c.json(memory, 201)
})

usersRouter.patch('/memories/:id', zValidator('json', z.object({
  content: z.string().min(1).max(500).optional(),
  alwaysKeep: z.boolean().optional(),
})), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const memory = await db.select().from(userMemories)
    .where(and(eq(userMemories.id, id), eq(userMemories.userId, userId))).get()
  if (!memory) return c.json({ error: 'Not found' }, 404)

  const { content, alwaysKeep } = c.req.valid('json')
  if (content == null && alwaysKeep == null) return c.json({ error: 'Nothing to update' }, 400)
  await db.update(userMemories).set({
    ...(content != null ? { content } : {}),
    ...(alwaysKeep != null ? { alwaysKeep } : {}),
    updatedAt: new Date(),
  }).where(eq(userMemories.id, id))

  if (content != null && content !== memory.content) await embedMemory(id, content)
  return c.json({ ok: true })
})

usersRouter.delete('/memories/:id', async (c) => {
  const removed = await deleteUserMemory(c.get('userId'), c.req.param('id'))
  return removed ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404)
})

/** Proposes user-level facts from the caller's own recent chats. Returns candidates for review —
 *  nothing is saved until the user posts one back via POST /memories. Streams progress because
 *  the scan makes one model call per session. */
usersRouter.post('/memories/suggest', rateLimitByUser(suggestLimiter, 'user-memory-suggest'), async (c) => {
  const userId = c.get('userId')
  // Clamped in suggestUserMemories, which owns the ceiling; a bad value falls back to the default.
  const sessionLimit = parseInt(c.req.query('limit') ?? '') || undefined
  return sseResponse('user-memory-suggest', async (send, signal) => {
    try {
      const suggestions = await suggestUserMemories(userId, sessionLimit, (done, total) => send({ processing: done, total }), signal)
      send({ done: true, suggestions })
    } catch (e) {
      if (signal.aborted) return
      log.error('[user-memory suggest]', e)
      send({ done: true, suggestions: [], error: 'Suggestion scan failed' })
    }
  })
})
