import { Hono } from 'hono'
import { db, sqlite, spaces, spaceMemories, spaceFiles, uploadedFiles, chatSessions, messages } from '../lib/db.ts'
import { eq, and, sql } from 'drizzle-orm'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { authMiddleware, type AppEnv } from '../middleware/auth.ts'
import { COLLECTION_HOLDS_NO_CHATS } from '../lib/ownership.ts'
import { getSpaceMemories, saveMemory, compactSpaceMemories, extractMemoryFacts, replaceExtractedMemories, retroExtractionInputs, embedMemory, deleteMemoryEmbeddings } from '../lib/memory/index.ts'
import { getNumberSetting } from '../lib/db.ts'
import { indexSession } from '../lib/chat-indexer.ts'
import { generateText } from 'ai'
import { getChatModel } from '../lib/llm.ts'
import { collectResourceText } from '../lib/files/resource-context.ts'
import { operationPrompt, TRANSFORM_MAX_CHARS } from '../lib/files/transforms.ts'
import { rateLimitByUser, suggestLimiter } from '../lib/rate-limit.ts'
import { sseResponse } from '../lib/sse.ts'
import { log } from '../lib/log.ts'

export const memoriesRouter = new Hono<AppEnv>()

memoriesRouter.use('*', authMiddleware)

/** Verify space belongs to the user, return 404 otherwise. */
async function verifySpaceOwner(spaceId: string, userId: string) {
  return db.select().from(spaces)
    .where(and(eq(spaces.id, spaceId), eq(spaces.userId, userId))).get()
}

memoriesRouter.get('/:spaceId/memories', async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  const memories = await getSpaceMemories(spaceId)
  return c.json({ memories })
})

memoriesRouter.get('/:spaceId/chat-index-status', async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  const total = (await db.select({ count: sql<number>`count(*)` }).from(chatSessions)
    .where(eq(chatSessions.spaceId, spaceId)).get())?.count ?? 0
  const { indexed } = sqlite.prepare(`
    SELECT COUNT(DISTINCT ccm.session_id) AS indexed
    FROM chat_chunk_meta ccm
    JOIN chat_sessions cs ON cs.id = ccm.session_id
    WHERE cs.space_id = ?
  `).get(spaceId) as { indexed: number }
  return c.json({ indexed, total })
})

memoriesRouter.post('/:spaceId/rebuild-chat-index', rateLimitByUser(suggestLimiter, 'rebuild-chat-index'), async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  const chats = await db.select().from(chatSessions).where(eq(chatSessions.spaceId, spaceId))
  const total = chats.length
  return sseResponse('rebuild-chat-index', async (send, signal) => {
    let errors = 0
    for (let i = 0; i < chats.length; i++) {
      if (signal.aborted) return
      send({ processing: i + 1, total })
      try { await indexSession(chats[i].id, signal) }
      catch (e) {
        if (signal.aborted) return
        log.error(`[chat-index] failed for ${chats[i].id.slice(0, 8)}:`, e)
        errors++
      }
    }
    send({ done: true, total, errors })
  })
})

memoriesRouter.post('/:spaceId/memories', zValidator('json', z.object({
  content: z.string().min(1).max(600),
})), async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  const space = await verifySpaceOwner(spaceId, userId)
  if (!space) return c.json({ error: 'Not found' }, 404)
  // Memory is accumulated from conversations, and a collection has none. The other routes on this
  // file only read, so an empty answer is already correct for them; this is the one that writes.
  if (space.kind === 'collection') return c.json({ error: COLLECTION_HOLDS_NO_CHATS }, 400)
  const { content } = c.req.valid('json')
  const id = await saveMemory(spaceId, content, 'manual')
  const memory = await db.select().from(spaceMemories).where(eq(spaceMemories.id, id)).get()
  return c.json(memory, 201)
})

memoriesRouter.patch('/:spaceId/memories/:id', zValidator('json', z.object({
  content: z.string().min(1).max(600).optional(),
  alwaysKeep: z.boolean().optional(),
})), async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  const id = c.req.param('id')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)

  const memory = await db.select().from(spaceMemories)
    .where(and(eq(spaceMemories.id, id), eq(spaceMemories.spaceId, spaceId))).get()
  if (!memory) return c.json({ error: 'Not found' }, 404)

  const { content, alwaysKeep } = c.req.valid('json')
  if (content == null && alwaysKeep == null) return c.json({ error: 'Nothing to update' }, 400)

  const contentChanged = content != null && content !== memory.content
  await db.update(spaceMemories).set({
    ...(content != null ? { content } : {}),
    ...(alwaysKeep != null ? { alwaysKeep } : {}),
    // A hand-edit is not a re-verification against the sources — clear the timestamp, keep the links.
    ...(contentChanged ? { checkedAt: null } : {}),
    updatedAt: new Date(),
  }).where(eq(spaceMemories.id, id))

  // Edited text must be re-embedded or relevance ranking keeps scoring the old wording.
  if (contentChanged) await embedMemory(id, content)
  return c.json({ ok: true })
})

memoriesRouter.delete('/:spaceId/memories/:id', async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  const id = c.req.param('id')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)

  const memory = await db.select().from(spaceMemories)
    .where(and(eq(spaceMemories.id, id), eq(spaceMemories.spaceId, spaceId))).get()
  if (!memory) return c.json({ error: 'Not found' }, 404)

  await db.delete(spaceMemories).where(eq(spaceMemories.id, id))
  deleteMemoryEmbeddings([id])
  return c.json({ ok: true })
})

memoriesRouter.delete('/:spaceId/memories', async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  const ids = (await getSpaceMemories(spaceId)).map(m => m.id)
  await db.delete(spaceMemories).where(eq(spaceMemories.spaceId, spaceId))
  deleteMemoryEmbeddings(ids)
  return c.json({ ok: true })
})

memoriesRouter.post('/:spaceId/compact', rateLimitByUser(suggestLimiter, 'compact-memories'), async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  const targetTokens = await getNumberSetting('dream_target', 700)
  const before = (await getSpaceMemories(spaceId)).length
  const compacted = await compactSpaceMemories(spaceId, targetTokens)
  const after = compacted ? (await getSpaceMemories(spaceId)).length : before
  return c.json({ ok: true, before, after, compacted })
})

memoriesRouter.post('/:spaceId/recreate-memories', rateLimitByUser(suggestLimiter, 'recreate-memories'), async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  const chats = await db.select().from(chatSessions).where(eq(chatSessions.spaceId, spaceId))
  const total = chats.length

  return sseResponse('recreate-memories', async (send, signal) => {
    if (signal.aborted) return
    let errors = 0
    const batches: Array<{ sessionId: string; facts: Awaited<ReturnType<typeof extractMemoryFacts>> }> = []
    for (let i = 0; i < chats.length; i++) {
      if (signal.aborted) return
      send({ processing: i + 1, total })
      const session = chats[i]
      try {
        const msgs = await db.select().from(messages).where(eq(messages.sessionId, session.id))
        const { userContent, assistantContent, sources } = retroExtractionInputs(msgs)
        const facts = userContent.trim()
          ? await extractMemoryFacts(userContent, assistantContent, sources, signal)
          : []
        if (signal.aborted) return
        batches.push({ sessionId: session.id, facts })
      } catch (e) {
        if (signal.aborted) return
        log.error(`  [recreate] extraction failed for session ${session.id.slice(0, 8)}:`, e)
        errors++
      }
    }
    if (signal.aborted) return
    // Keep the old memories unless every extraction succeeded; replacement itself is rolled back
    // on failure or abort, so a transient error never leaves the space with fewer memories.
    if (errors === 0) {
      try {
        await replaceExtractedMemories(spaceId, batches, { signal })
      } catch (e) {
        if (signal.aborted) return
        log.error('  [recreate] replacement failed:', e)
        errors++
      }
    }
    send({ done: true, total, errors })
  })
})

memoriesRouter.get('/:spaceId/files', async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  const rows = await db.select({
    id: uploadedFiles.id,
    filename: uploadedFiles.filename,
    size: uploadedFiles.size,
    createdAt: uploadedFiles.createdAt,
    kind: uploadedFiles.kind,
    origin: uploadedFiles.origin,
  })
    .from(spaceFiles)
    .innerJoin(uploadedFiles, eq(spaceFiles.fileId, uploadedFiles.id))
    .where(eq(spaceFiles.spaceId, spaceId))
  return c.json(rows)
})

memoriesRouter.post('/:spaceId/transform', rateLimitByUser(suggestLimiter, 'transform-memory'), zValidator('json', z.object({
  operation: z.enum(['summarize']),
  fileIds: z.array(z.string()).optional(),
})), async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  const { operation, fileIds } = c.req.valid('json')
  const space = await verifySpaceOwner(spaceId, userId)
  if (!space) return c.json({ error: 'Not found' }, 404)
  // The summary is saved as memory, which a collection never reads (see the POST above).
  if (space.kind === 'collection') return c.json({ error: COLLECTION_HOLDS_NO_CHATS }, 400)

  // The space's tagged files, narrowed to the selection when the panel has checkboxes ticked.
  const tagged = await db.select({ fileId: spaceFiles.fileId }).from(spaceFiles)
    .where(eq(spaceFiles.spaceId, spaceId))
  const taggedIds = tagged.map(t => t.fileId)
  const targetIds = fileIds?.length ? taggedIds.filter(id => fileIds.includes(id)) : taggedIds

  const { text: context, chunkCount } = collectResourceText(targetIds, TRANSFORM_MAX_CHARS)
  if (!context) return c.json({ error: 'No resource content found in this space' }, 400)

  log.info(`\n━━━ [transform:${operation}] space=${spaceId}  ${chunkCount} chunks  ${context.length} chars`)

  const { text } = await generateText({
    model: getChatModel(),
    prompt: operationPrompt(operation, context),
    abortSignal: AbortSignal.timeout(120_000),
  })

  if (!text.trim()) return c.json({ error: 'Model returned empty response' }, 500)

  const label = operation === 'summarize' ? 'Resource summary' : operation
  const content = `${label}: ${text.trim()}`
  const memoryId = await saveMemory(spaceId, content, 'extraction')
  log.info(`  [transform] saved memory ${memoryId}`)
  return c.json({ memoryId, content: text.trim() })
})

memoriesRouter.post('/:spaceId/files', zValidator('json', z.object({ fileId: z.string() })), async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  const { fileId } = c.req.valid('json')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  const file = await db.select().from(uploadedFiles)
    .where(and(eq(uploadedFiles.id, fileId), eq(uploadedFiles.userId, userId))).get()
  if (!file) return c.json({ error: 'File not found' }, 404)
  await db.insert(spaceFiles).values({ spaceId, fileId }).onConflictDoNothing()
  return c.json({ ok: true })
})

memoriesRouter.delete('/:spaceId/files/:fileId', async (c) => {
  const userId = c.get('userId')
  const spaceId = c.req.param('spaceId')
  const fileId = c.req.param('fileId')
  if (!await verifySpaceOwner(spaceId, userId)) return c.json({ error: 'Not found' }, 404)
  await db.delete(spaceFiles).where(and(eq(spaceFiles.spaceId, spaceId), eq(spaceFiles.fileId, fileId)))
  return c.json({ ok: true })
})
