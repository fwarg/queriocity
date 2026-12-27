import { Hono } from 'hono'
import { db, sqlite, chatSessions, messages, spaces, spaceMemories, monitorRuns, users, parseSettings } from '../lib/db.ts'
import { eq, and, desc, ne, count, isNull, or, sql, inArray } from 'drizzle-orm'
import { zValidator } from '@hono/zod-validator'
import { HISTORY_SEARCH_MAX } from '../../shared/limits.ts'
import { z } from 'zod'
import { authMiddleware, type AppEnv } from '../middleware/auth.ts'
import { COLLECTION_HOLDS_NO_CHATS } from '../lib/ownership.ts'
import { deleteSessionAutoMemories, extractMemoriesPostHoc, extractMemoryFacts, replaceExtractedMemories, retroExtractionInputs } from '../lib/memory/index.ts'
import { deleteSessionImages } from '../lib/image-store.ts'
import { canMoveChat } from '../lib/space-lock.ts'
import { deindexContent, deindexSession, indexSession } from '../lib/chat-indexer.ts'
import { parseLockedBy } from '../lib/files/confidential.ts'
import { discardRun } from '../lib/stream-buffer.ts'
import { rateLimitByUser, suggestLimiter } from '../lib/rate-limit.ts'
import { feedbackFor, setFeedback, deleteFeedback } from '../lib/feedback.ts'
import { FEEDBACK_REASONS, FEEDBACK_COMMENT_MAX } from '../../shared/feedback.ts'
import { log } from '../lib/log.ts'

export const historyRouter = new Hono<AppEnv>()

historyRouter.use('*', authMiddleware)

historyRouter.get('/', async (c) => {
  const userId = c.get('userId')
  // Unparseable values fall back to the defaults; negative values would otherwise turn into
  // SQLite's `LIMIT -1` (no limit) or an invalid offset.
  const intParam = (raw: string | undefined, fallback: number): number => {
    const n = parseInt(raw ?? '', 10)
    return Number.isNaN(n) ? fallback : n
  }
  const limit = Math.min(Math.max(intParam(c.req.query('limit'), 50), 1), 200)
  const offset = Math.max(intParam(c.req.query('offset'), 0), 0)
  const sort = c.req.query('sort') === 'created' ? 'created' : 'updated'
  const orderCol = sort === 'created' ? chatSessions.createdAt : chatSessions.updatedAt
  // Optional server-side space filter. Without it the caller can only narrow whatever page it
  // already holds, so a space whose chats fall outside the most recent `limit` looks empty while
  // its chat count — computed over every chat — says otherwise.
  const spaceId = c.req.query('spaceId')
  // `locked` is joined in rather than derived client-side: the chat list is where chats are picked
  // and reassigned, so it has to show the lock without the client cross-referencing the space list.
  const baseQuery = db.select({
    id: chatSessions.id, title: chatSessions.title, spaceId: chatSessions.spaceId,
    locked: sql<number>`coalesce(${spaces.offline}, 0)`,
    // The chat's own lock (it read a confidential collection or resource), separate from its space's.
    chatLocked: chatSessions.locked,
    lockedBy: chatSessions.lockedBy,
    createdAt: chatSessions.createdAt, updatedAt: chatSessions.updatedAt,
  })
    .from(chatSessions)
    .leftJoin(monitorRuns, eq(chatSessions.id, monitorRuns.sessionId))
    .leftJoin(spaces, eq(chatSessions.spaceId, spaces.id))
  const where = and(
    eq(chatSessions.userId, userId),
    or(isNull(monitorRuns.id), eq(chatSessions.graduated, 1)),
    ...(spaceId ? [eq(chatSessions.spaceId, spaceId)] : []),
  )
  const [items, totalRow] = await Promise.all([
    baseQuery.where(where).orderBy(desc(orderCol)).limit(limit).offset(offset),
    db.select({ total: count() }).from(chatSessions).leftJoin(monitorRuns, eq(chatSessions.id, monitorRuns.sessionId)).where(where).get(),
  ])
  return c.json({ items: items.map(withLockReasons), total: totalRow?.total ?? 0 })
})

/** The query as FTS5 word prefixes: each word must begin a word of the message. Each is quoted, so
 *  nothing typed is read as FTS syntax. Null when the query holds no words at all. */
export function ftsPrefixQuery(q: string): string | null {
  const words = q.match(/[\p{L}\p{N}]+/gu)
  return words ? words.map(w => `"${w}"*`).join(' ') : null
}

const SEARCH_COLUMNS = `cs.id, cs.title, cs.user_id AS userId, cs.space_id AS spaceId, cs.locked AS chatLocked,
  cs.locked_by AS lockedBy, cs.created_at AS createdAt, cs.updated_at AS updatedAt`
// Monitor runs are listed under their monitor until a user graduates one into a chat.
const LISTED_CHAT = 'cs.user_id = ? AND (mr.id IS NULL OR cs.graduated = 1)'

historyRouter.get('/search', async (c) => {
  const userId = c.get('userId')
  const q = (c.req.query('q') ?? '').trim()
  if (!q) return c.json([])
  // Titles are few and short, so they keep substring matching; the % and _ a user types are
  // escaped to match themselves. Message content goes through the full-text index instead, which
  // matches word prefixes — a LIKE there scanned every message ever written.
  const like = `%${q.replace(/[\\%_]/g, ch => `\\${ch}`)}%`
  const fts = ftsPrefixQuery(q)
  // Aliased to camelCase: this is the one endpoint built from raw SQL rather than drizzle, and
  // returning `space_id` meant every searched chat reached the client with `spaceId` undefined —
  // no padlock, unlocked spaces offered as move targets for a locked chat, and the next message
  // posted without a space at all.
  const byTitle = `
    SELECT ${SEARCH_COLUMNS} FROM chat_sessions cs
    LEFT JOIN monitor_runs mr ON mr.session_id = cs.id
    WHERE ${LISTED_CHAT} AND cs.title LIKE ? ESCAPE '\\' COLLATE NOCASE`
  const byContent = `
    SELECT ${SEARCH_COLUMNS} FROM messages_fts
    JOIN messages m ON m.rowid = messages_fts.rowid
    JOIN chat_sessions cs ON cs.id = m.session_id
    LEFT JOIN monitor_runs mr ON mr.session_id = cs.id
    WHERE messages_fts MATCH ? AND ${LISTED_CHAT}`
  const results = fts
    ? sqlite.prepare(`${byTitle} UNION ${byContent} ORDER BY updatedAt DESC LIMIT ${HISTORY_SEARCH_MAX}`).all(userId, like, fts, userId)
    : sqlite.prepare(`${byTitle} ORDER BY updatedAt DESC LIMIT ${HISTORY_SEARCH_MAX}`).all(userId, like)
  return c.json((results as Array<{ lockedBy: string | null }>).map(withLockReasons))
})

historyRouter.get('/:id', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const session = await db.select().from(chatSessions)
    .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))).get()

  if (!session) return c.json({ error: 'Not found' }, 404)

  const msgs = await db.select().from(messages).where(eq(messages.sessionId, id))
  // Notes saved from this chat's answers, so each answer can say where it went.
  const notes = sqlite.query(`
    SELECT id, filename AS title, origin_message_id AS messageId FROM uploaded_files
    WHERE user_id = ? AND origin_session_id = ? AND origin_message_id IS NOT NULL ORDER BY created_at
  `).all(userId, id) as Array<{ id: string; title: string; messageId: string }>
  const byMessage = new Map<string, Array<{ id: string; title: string }>>()
  for (const n of notes) byMessage.set(n.messageId, [...(byMessage.get(n.messageId) ?? []), { id: n.id, title: n.title }])

  const feedback = feedbackFor(id)

  return c.json({ session, messages: msgs.map(m => ({ ...m, savedNotes: byMessage.get(m.id) ?? [], feedback: feedback.get(m.id) })) })
})

const feedbackSchema = z.object({
  rating: z.union([z.literal(1), z.literal(-1), z.null()]),
  reasons: z.array(z.enum(FEEDBACK_REASONS)).max(FEEDBACK_REASONS.length).transform(r => [...new Set(r)]),
  comment: z.string().max(FEEDBACK_COMMENT_MAX),
})

/** Rates one answer. Refused unless the user opted in: the setting is the consent to keep it. */
historyRouter.put('/:id/messages/:mid/feedback', zValidator('json', feedbackSchema), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const mid = c.req.param('mid')
  const user = await db.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).get()
  if (parseSettings(user?.settings ?? '{}').researchFeedback !== true) return c.json({ error: 'Answer feedback is turned off in your settings' }, 403)
  const answer = await db.select({ id: messages.id }).from(messages)
    .innerJoin(chatSessions, eq(chatSessions.id, messages.sessionId))
    .where(and(eq(messages.id, mid), eq(messages.sessionId, id), eq(messages.role, 'assistant'), eq(chatSessions.userId, userId))).get()
  if (!answer) return c.json({ error: 'Not found' }, 404)
  setFeedback(id, mid, c.req.valid('json'))
  return c.json({ ok: true })
})

/** Pins or unpins one message: a pinned message is kept in full when the chat outgrows the context. */
historyRouter.patch('/:id/messages/:mid', zValidator('json', z.object({ pinned: z.boolean() })), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const session = await db.select({ id: chatSessions.id }).from(chatSessions)
    .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))).get()
  if (!session) return c.json({ error: 'Not found' }, 404)

  const updated = await db.update(messages).set({ pinned: c.req.valid('json').pinned })
    .where(and(eq(messages.id, c.req.param('mid')), eq(messages.sessionId, id))).returning({ id: messages.id })
  if (!updated.length) return c.json({ error: 'Not found' }, 404)
  return c.json({ ok: true })
})

/** Deletes one turn of a chat (a question and its answer), along with its chat-RAG chunks and
 *  generated images. Memories already extracted from it stay; they are managed separately. */
historyRouter.delete('/:id/messages', zValidator('json', z.object({ ids: z.array(z.string()).min(1).max(2) })), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const session = await db.select({ id: chatSessions.id }).from(chatSessions)
    .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))).get()
  if (!session) return c.json({ error: 'Not found' }, 404)

  const deleted = await db.delete(messages)
    .where(and(eq(messages.sessionId, id), inArray(messages.id, c.req.valid('json').ids)))
    .returning({ id: messages.id, content: messages.content })
  if (!deleted.length) return c.json({ error: 'Not found' }, 404)
  deleteFeedback(deleted.map(m => m.id))
  // The stored report indexes into the old message list; the next turn writes a fresh one.
  await db.update(chatSessions).set({ contextReport: null }).where(eq(chatSessions.id, id))
  for (const m of deleted) deindexContent(id, m.content)
  deleteSessionImages(deleted.map(m => m.content)).catch(e => log.error('[image] cleanup failed:', e))
  return c.json({ ok: true })
})

historyRouter.patch('/:id', rateLimitByUser(suggestLimiter, 'history-update'), zValidator('json', z.object({
  title: z.string().min(1).max(200).optional(),
  spaceId: z.string().uuid().nullable().optional(),
})), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const body = c.req.valid('json')

  const session = await db.select().from(chatSessions)
    .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))).get()

  if (!session) return c.json({ error: 'Not found' }, 404)

  const update: Partial<typeof chatSessions.$inferInsert> = { updatedAt: new Date() }
  if (body.title !== undefined) Object.assign(update, { title: body.title, autoTitleScope: null })
  if (body.spaceId !== undefined) {
    if (body.spaceId !== null) {
      const space = await db.select().from(spaces).where(and(eq(spaces.id, body.spaceId), eq(spaces.userId, userId))).get()
      if (!space) return c.json({ error: 'Space not found' }, 404)
      // A collection groups resources and holds no chats. Refused here rather than left to the UI:
      // this is the one route that puts a chat in a space, so it is where the invariant lives.
      if (space.kind === 'collection') return c.json({ error: COLLECTION_HOLDS_NO_CHATS }, 400)
    }
    // A chat in a locked space read its documents under a promise of no egress; moving it to a
    // space that still has web access breaks that. `null` is the most permissive destination here,
    // not the safest — a chat with no space is an ordinary chat. Its auto-memories travel with it
    // below, so this covers those too. Moving *into* a locked space only tightens, and is allowed.
    if (!await canMoveChat(session.spaceId, body.spaceId)) {
      return c.json({
        error: 'This chat is in a locked space and can only be moved to another locked space.',
      }, 409)
    }
    update.spaceId = body.spaceId
  }

  await db.update(chatSessions).set(update).where(eq(chatSessions.id, id))

  // Migrate auto memories when chat changes space
  if (body.spaceId !== undefined && body.spaceId !== session.spaceId) {
    const autoMemoriesFilter = and(eq(spaceMemories.sessionId, id), ne(spaceMemories.source, 'manual'))
    if (body.spaceId === null) {
      deindexSession(id)
      await deleteSessionAutoMemories(id)
    } else if (session.spaceId) {
      // Moving between spaces — chat_chunks join through chat_sessions so no reindex needed
      await db.update(spaceMemories).set({ spaceId: body.spaceId }).where(autoMemoriesFilter)
    } else {
      // Newly assigned to a space — retroactively extract memories and index chat history
      const msgs = await db.select().from(messages).where(eq(messages.sessionId, id))
      const { userContent, assistantContent, sources } = retroExtractionInputs(msgs)
      if (userContent) {
        extractMemoriesPostHoc(body.spaceId, id, userContent, assistantContent, sources)
          .catch(e => log.error('[memory] retroactive extraction failed:', e))
      }
      indexSession(id).catch(e => log.error('[chat-index] retroactive index failed:', e))
    }
  }

  return c.json({ ok: true })
})

historyRouter.post('/:id/recreate-memories', rateLimitByUser(suggestLimiter, 'history-recreate-memories'), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const session = await db.select().from(chatSessions)
    .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))).get()

  if (!session) return c.json({ error: 'Not found' }, 404)
  if (!session.spaceId) return c.json({ error: 'Chat is not in a space' }, 400)
  const spaceId = session.spaceId

  const msgs = await db.select().from(messages).where(eq(messages.sessionId, id))
  const { userContent, assistantContent, sources } = retroExtractionInputs(msgs)
  // Extract first, and replace only once extraction succeeds, so a failed/aborted run leaves the
  // existing memories intact instead of deleting them before the replacement exists.
  void (async () => {
    try {
      const facts = userContent.trim()
        ? await extractMemoryFacts(userContent, assistantContent, sources)
        : []
      await replaceExtractedMemories(spaceId, [{ sessionId: id, facts }], { sessionId: id })
    } catch (e) {
      log.error('[memory] recreate extraction failed:', e)
    }
  })()
  indexSession(id).catch(e => log.error('[chat-index] reindex failed:', e))

  return c.json({ ok: true })
})

historyRouter.delete('/:id', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const session = await db.select().from(chatSessions)
    .where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))).get()

  // A chat still answering its first question has no row yet, only a run.
  const discarded = discardRun(id, userId)
  if (!session) return discarded ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404)

  const msgs = await db.select({ content: messages.content }).from(messages).where(eq(messages.sessionId, id))
  deindexSession(id)
  await deleteSessionAutoMemories(id)
  await db.delete(chatSessions).where(eq(chatSessions.id, id))
  deleteSessionImages(msgs.map(m => m.content)).catch(e => log.error('[image] cleanup failed:', e))

  return c.json({ ok: true })
})

/** The chat's `locked_by` names as an array, for the banner that says why it is locked. */
const withLockReasons = <T extends { lockedBy: string | null }>(row: T) => ({ ...row, lockedBy: parseLockedBy(row.lockedBy) })
