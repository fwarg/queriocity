import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { generateText, embed } from 'ai'
import { db, users, invites, chatSessions, spaces, spaceMemories, userMemories, uploadedFiles, authCredentials, getAppSetting, getNumberSetting, setAppSetting, bumpTokenVersion } from '../lib/db.ts'
import { similarityReport, SIMILARITY_REPORT_LIMIT } from '../lib/files/related.ts'
import { relatedMinSimilarity as relatedMinSimilaritySetting, relatedMinRelevance as relatedMinRelevanceSetting, notesRagBudget as notesRagBudgetSetting, topicMinSimilarity as topicMinSimilaritySetting, exploreMinRelevance, tagMatchSimilarity as tagMatchSimilaritySetting, tagPlaceSimilarity as tagPlaceSimilaritySetting, memoryTokenBudget as memoryTokenBudgetSetting, spaceRagBudget as spaceRagBudgetSetting } from '../lib/rag-settings.ts'
import { eq, desc } from 'drizzle-orm'
import { indexSession, deindexSession } from '../lib/chat-indexer.ts'
import { EMBED_MAX_INPUT_CHARS, smallModelInputChars, researchMaxTokens as researchMaxTokensSetting } from '../lib/llm.ts'
import { MIN_URL_CONTEXT_CHARS, SCRAPE_MAX_CHARS } from '../lib/fetch-url.ts'
import { contextLimit, shareSettingKey } from '../lib/context-limits.ts'
import { meterBudgetChars } from '../lib/trim-messages.ts'
import { ATTACHMENT_HARD_MAX_CHARS, MIN_SHARE_PERCENT } from '../../shared/context-limits.ts'
import { randomUUID, randomInt } from 'crypto'
import { rateLimitByUser, inviteLimiter } from '../lib/rate-limit.ts'
import { hashPassword } from '../lib/auth.ts'
import { authMiddleware, adminMiddleware, type AppEnv } from '../middleware/auth.ts'
import { getChatModel, getSmallModel, getThinkingModel, getEmbeddingModel, modelTarget, envModelTarget, displayName, languageModel } from '../lib/llm.ts'
import { loadCatalogue, saveCatalogue, keyStatus, cloudTarget, catalogueSchema, defaultModelsSchema, loadDefaultModels, saveDefaultModels, brokenDefault } from '../lib/llm-catalogue.ts'
import { listProviderModels } from '../lib/model-listing.ts'
import { allLlmAccess, setLlmAccess, monthlyLlmUsage, meteredUsage } from '../lib/llm-usage.ts'
import { monthKey } from '../lib/search/usage.ts'
import { rerank, rerankEnabled } from '../lib/reranker.ts'
import { runDream, deleteMemoryEmbeddings } from '../lib/memory/index.ts'
import { deleteFileChunks } from '../lib/vector-cleanup.ts'
import { deleteUserImages } from '../lib/image-store.ts'
import { describeProviders, PROVIDERS } from '../lib/search/index.ts'
import { loadSearchPolicy, saveSearchPolicy, resetSearchPolicy, hasStoredSearchPolicy, searchPolicySchema } from '../lib/search/policy.ts'
import { telemetrySnapshot } from '../lib/search/telemetry.ts'
import { monthlyUsage } from '../lib/search/usage.ts'
import { DEFAULT_COLLECTION_FULL_TEXT_TOKENS, DEFAULT_COLLECTION_FULL_TEXT_TOKENS_CLOUD } from '../lib/turn/collection.ts'
import { DEFAULT_EXPLORE_MAX_STEPS, MAX_EXPLORE_STEPS } from '../lib/turn/collection-agent.ts'
import { log } from '../lib/log.ts'
import { envString } from '../lib/config.ts'
import type { DefaultModelRole } from '../../shared/llm-catalogue.ts'

type ProbeResult = { ok: boolean; ms: number; info: string }

/** One tiny generation against a model, timed; failures are reported, not thrown. */
async function probeChat(model: ReturnType<typeof getChatModel>, maxOutputTokens: number): Promise<ProbeResult> {
  const t = performance.now()
  try {
    const { text } = await generateText({
      model,
      messages: [{ role: 'user', content: 'Reply with one word: OK' }],
      maxOutputTokens,
    })
    return { ok: true, ms: Math.round(performance.now() - t), info: text.trim().slice(0, 80) }
  } catch (e: unknown) {
    return { ok: false, ms: Math.round(performance.now() - t), info: String(e instanceof Error ? e.message : e).slice(0, 120) }
  }
}

/** Random temporary password that satisfies validatePassword's complexity rules. */
function generateTempPassword(): string {
  const pick = (set: string, n: number) =>
    Array.from({ length: n }, () => set[randomInt(set.length)]).join('')
  const chars = pick('ABCDEFGHJKLMNPQRSTUVWXYZ', 3) + pick('abcdefghijkmnpqrstuvwxyz', 5)
    + pick('23456789', 3) + pick('!@#$%&*?', 2)
  // Fisher-Yates, so the character classes aren't in a predictable order.
  const out = chars.split('')
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out.join('')
}

export const adminRouter = new Hono<AppEnv>()

adminRouter.use('*', authMiddleware)
adminRouter.use('*', adminMiddleware)

adminRouter.get('/settings', async (c) => {
  const [memoryTokenBudget, userMemoryTokenBudget, dreamHour, dreamThreshold, dreamTarget, dreamDeep, memoryExtractChars, rerankTopN, ragTopK, ragMinRelevance, ragMinSimilarity, spaceRagBudget, queryReformulation, chatTitleModel, fetchMaxPages, fetchSummarizeOverflow, compressHistoryOverflow, resourceSummary, relatedMinSimilarity, relatedMinRelevance, notesRagBudget, topicMinSimilarity, collectionFullTextTokens, collectionFullTextTokensCloud, collectionExploreMaxSteps, collectionExploreMinRelevance, researchMaxTokens, tagMatchSimilarity, tagPlaceSimilarity, rss, attachment, url] = await Promise.all([
    memoryTokenBudgetSetting(),
    getNumberSetting('user_memory_token_budget', 300),
    getNumberSetting('dream_hour', -1),
    getNumberSetting('dream_threshold', 1500),
    getNumberSetting('dream_target', 700),
    getAppSetting('dream_deep', 'false').then(v => v === 'true'),
    getNumberSetting('memory_extract_chars', 6000),
    getNumberSetting('rerank_top_n', 15),
    getNumberSetting('rag_top_k', 15),
    getNumberSetting('rag_min_relevance', 0),
    getNumberSetting('rag_min_similarity', 0),
    spaceRagBudgetSetting(),
    getAppSetting('query_reformulation', 'true').then(v => v === 'true'),
    getAppSetting('chat_title_model', 'true').then(v => v === 'true'),
    getNumberSetting('fetch_max_pages', 8),
    getAppSetting('fetch_summarize_overflow', 'false').then(v => v === 'true'),
    getAppSetting('compress_history_overflow', 'false').then(v => v === 'true'),
    getAppSetting('resource_summary', 'true').then(v => v === 'true'),
    relatedMinSimilaritySetting(),
    relatedMinRelevanceSetting(),
    notesRagBudgetSetting(),
    topicMinSimilaritySetting(),
    getNumberSetting('collection_full_text_tokens', DEFAULT_COLLECTION_FULL_TEXT_TOKENS),
    getNumberSetting('collection_full_text_tokens_cloud', DEFAULT_COLLECTION_FULL_TEXT_TOKENS_CLOUD),
    getNumberSetting('collection_explore_max_steps', DEFAULT_EXPLORE_MAX_STEPS),
    exploreMinRelevance(),
    researchMaxTokensSetting(),
    tagMatchSimilaritySetting(),
    tagPlaceSimilaritySetting(),
    contextLimit('rss'),
    contextLimit('attachment'),
    contextLimit('url'),
  ])
  // Read-only, derived from the model context env vars. Two of the settings above are silently
  // clamped by these at use time, so the panel needs them to show what a value actually does
  // rather than what was typed.
  return c.json({ memoryTokenBudget, userMemoryTokenBudget, dreamHour, dreamThreshold, dreamTarget, dreamDeep, memoryExtractChars, rerankTopN, ragTopK, ragMinRelevance, ragMinSimilarity, spaceRagBudget, queryReformulation, chatTitleModel, fetchMaxPages, contextLimits: { rss, attachment, url }, contextModels: await contextModels(), fetchSummarizeOverflow, compressHistoryOverflow, resourceSummary, relatedMinSimilarity, relatedMinRelevance, notesRagBudget, topicMinSimilarity, collectionFullTextTokens, collectionFullTextTokensCloud, collectionExploreMaxSteps, collectionExploreMinRelevance, researchMaxTokens, tagMatchSimilarity, tagPlaceSimilarity, rerankEnabled: rerankEnabled(), limits: { smallModelInputChars: smallModelInputChars(), embedInputChars: EMBED_MAX_INPUT_CHARS, scrapeMaxChars: SCRAPE_MAX_CHARS, minUrlContextChars: MIN_URL_CONTEXT_CHARS } })
})

/** What each model's limits are worked out from: the default chat model, then every enabled catalogue one. */
async function contextModels(): Promise<Array<{ label: string; inputChars: number }>> {
  const chat = modelTarget('chat')
  const { providers, models } = await loadCatalogue()
  const enabled = models.filter(m => m.enabled && providers.some(p => p.id === m.providerId && p.enabled))
  return [{ label: `${displayName(chat)} (default)`, contextTokens: chat.contextTokens }, ...enabled]
    .map(m => ({ label: m.label, inputChars: meterBudgetChars(m.contextTokens) }))
}

const share = z.number().int().min(MIN_SHARE_PERCENT).max(100).optional()
/** A ceiling in characters; 0 is none. */
const ceiling = (min: number, max: number) => z.union([z.literal(0), z.number().int().min(min).max(max)]).optional()

adminRouter.patch('/settings', zValidator('json', z.object({
  memoryTokenBudget: z.number().int().min(100).max(10000).optional(),
  userMemoryTokenBudget: z.number().int().min(0).max(5000).optional(),
  dreamHour: z.number().int().min(-1).max(23).optional(),
  dreamThreshold: z.number().int().min(100).max(50000).optional(),
  dreamTarget: z.number().int().min(100).max(50000).optional(),
  dreamDeep: z.boolean().optional(),
  memoryExtractChars: z.number().int().min(500).max(100000).optional(),
  rerankTopN: z.number().int().min(1).max(100).optional(),
  ragTopK: z.number().int().min(1).max(100).optional(),
  ragMinRelevance: z.number().min(0).max(1).optional(),
  ragMinSimilarity: z.number().min(0).max(1).optional(),
  relatedMinSimilarity: z.number().min(0).max(1).optional(),
  relatedMinRelevance: z.number().min(0).max(1).optional(),
  attachmentChars: ceiling(1000, ATTACHMENT_HARD_MAX_CHARS),
  attachmentContextShare: share,
  spaceRagBudget: z.number().int().min(0).max(10000).optional(),
  notesRagBudget: z.number().int().min(0).max(10000).optional(),
  collectionFullTextTokens: z.number().int().min(0).max(1_000_000).optional(),
  collectionFullTextTokensCloud: z.number().int().min(0).max(1_000_000).optional(),
  collectionExploreMaxSteps: z.number().int().min(3).max(MAX_EXPLORE_STEPS).optional(),
  collectionExploreMinRelevance: z.number().min(0).max(1).optional(),
  researchMaxTokens: z.number().int().min(1000).max(200_000).optional(),
  topicMinSimilarity: z.number().min(0).max(1).optional(),
  tagMatchSimilarity: z.number().min(0).max(1).optional(),
  tagPlaceSimilarity: z.number().min(0).max(1).optional(),
  queryReformulation: z.boolean().optional(),
  chatTitleModel: z.boolean().optional(),
  rssFeedCharsBudget: ceiling(5000, 2_000_000),
  rssContextShare: share,
  fetchMaxPages: z.number().int().min(0).max(50).optional(),
  fetchMaxUrlContextChars: ceiling(MIN_URL_CONTEXT_CHARS, SCRAPE_MAX_CHARS),
  urlContextShare: share,
  fetchSummarizeOverflow: z.boolean().optional(),
  compressHistoryOverflow: z.boolean().optional(),
  resourceSummary: z.boolean().optional(),
})), async (c) => {
  const body = c.req.valid('json')
  if (body.dreamTarget != null && body.dreamThreshold != null && body.dreamTarget > body.dreamThreshold)
    return c.json({ error: 'dreamTarget must be <= dreamThreshold' }, 400)
  if (body.dreamThreshold != null && body.memoryTokenBudget != null && body.dreamThreshold > body.memoryTokenBudget)
    return c.json({ error: 'dreamThreshold must be <= memoryTokenBudget' }, 400)
  const ops: Promise<void>[] = []
  if (body.memoryTokenBudget != null) ops.push(setAppSetting('memory_token_budget', String(body.memoryTokenBudget)))
  if (body.userMemoryTokenBudget != null) ops.push(setAppSetting('user_memory_token_budget', String(body.userMemoryTokenBudget)))
  if (body.dreamHour != null) ops.push(setAppSetting('dream_hour', String(body.dreamHour)))
  if (body.dreamThreshold != null) ops.push(setAppSetting('dream_threshold', String(body.dreamThreshold)))
  if (body.dreamTarget != null) ops.push(setAppSetting('dream_target', String(body.dreamTarget)))
  if (body.dreamDeep != null) ops.push(setAppSetting('dream_deep', String(body.dreamDeep)))
  if (body.memoryExtractChars != null) ops.push(setAppSetting('memory_extract_chars', String(body.memoryExtractChars)))
  if (body.rerankTopN != null) ops.push(setAppSetting('rerank_top_n', String(body.rerankTopN)))
  if (body.ragTopK != null) ops.push(setAppSetting('rag_top_k', String(body.ragTopK)))
  if (body.ragMinRelevance != null) ops.push(setAppSetting('rag_min_relevance', String(body.ragMinRelevance)))
  if (body.ragMinSimilarity != null) ops.push(setAppSetting('rag_min_similarity', String(body.ragMinSimilarity)))
  if (body.relatedMinSimilarity != null) ops.push(setAppSetting('related_min_similarity', String(body.relatedMinSimilarity)))
  if (body.relatedMinRelevance != null) ops.push(setAppSetting('related_min_relevance', String(body.relatedMinRelevance)))
  if (body.attachmentChars != null) ops.push(setAppSetting('attachment_chars', String(body.attachmentChars)))
  if (body.spaceRagBudget != null) ops.push(setAppSetting('space_rag_budget', String(body.spaceRagBudget)))
  if (body.notesRagBudget != null) ops.push(setAppSetting('notes_rag_budget', String(body.notesRagBudget)))
  if (body.collectionFullTextTokens != null) ops.push(setAppSetting('collection_full_text_tokens', String(body.collectionFullTextTokens)))
  if (body.collectionFullTextTokensCloud != null) ops.push(setAppSetting('collection_full_text_tokens_cloud', String(body.collectionFullTextTokensCloud)))
  if (body.collectionExploreMaxSteps != null) ops.push(setAppSetting('collection_explore_max_steps', String(body.collectionExploreMaxSteps)))
  if (body.researchMaxTokens != null) ops.push(setAppSetting('research_max_tokens', String(body.researchMaxTokens)))
  if (body.collectionExploreMinRelevance != null) ops.push(setAppSetting('collection_explore_min_relevance', String(body.collectionExploreMinRelevance)))
  if (body.topicMinSimilarity != null) ops.push(setAppSetting('topic_min_similarity', String(body.topicMinSimilarity)))
  if (body.tagMatchSimilarity != null) ops.push(setAppSetting('tag_match_similarity', String(body.tagMatchSimilarity)))
  if (body.tagPlaceSimilarity != null) ops.push(setAppSetting('tag_place_similarity', String(body.tagPlaceSimilarity)))
  if (body.queryReformulation != null) ops.push(setAppSetting('query_reformulation', String(body.queryReformulation)))
  if (body.chatTitleModel != null) ops.push(setAppSetting('chat_title_model', String(body.chatTitleModel)))
  if (body.rssFeedCharsBudget != null) ops.push(setAppSetting('rss_feed_chars_budget', String(body.rssFeedCharsBudget)))
  if (body.rssContextShare != null) ops.push(setAppSetting(shareSettingKey('rss'), String(body.rssContextShare)))
  if (body.attachmentContextShare != null) ops.push(setAppSetting(shareSettingKey('attachment'), String(body.attachmentContextShare)))
  if (body.urlContextShare != null) ops.push(setAppSetting(shareSettingKey('url'), String(body.urlContextShare)))
  if (body.fetchMaxPages != null) ops.push(setAppSetting('fetch_max_pages', String(body.fetchMaxPages)))
  if (body.fetchMaxUrlContextChars != null) ops.push(setAppSetting('fetch_max_url_context_chars', String(body.fetchMaxUrlContextChars)))
  if (body.fetchSummarizeOverflow != null) ops.push(setAppSetting('fetch_summarize_overflow', String(body.fetchSummarizeOverflow)))
  if (body.compressHistoryOverflow != null) ops.push(setAppSetting('compress_history_overflow', String(body.compressHistoryOverflow)))
  if (body.resourceSummary != null) ops.push(setAppSetting('resource_summary', String(body.resourceSummary)))
  await Promise.all(ops)
  return c.json({ ok: true })
})

/** Pairwise "Similar content" scores over the admin's own library, for calibrating its thresholds.
 *  Only the caller's resources: an admin tool, but not a way to read other users' titles. */
adminRouter.get('/similarity', async (c) => {
  const [report, minSimilarity, minRelevance] = await Promise.all([
    similarityReport(c.get('userId')), relatedMinSimilaritySetting(), relatedMinRelevanceSetting(),
  ])
  return c.json({ ...report, minSimilarity, minRelevance, reranker: rerankEnabled(), limit: SIMILARITY_REPORT_LIMIT })
})

adminRouter.get('/search', async (c) => {
  const [policy, stored] = await Promise.all([loadSearchPolicy(), hasStoredSearchPolicy()])
  return c.json({ policy, stored, providers: describeProviders(), telemetry: telemetrySnapshot(), usage: monthlyUsage() })
})

const knownProviders = new Set(PROVIDERS.map(p => p.id))

adminRouter.put('/search', zValidator('json', searchPolicySchema.refine(
  p => Object.keys(p.providers).every(id => knownProviders.has(id)),
  { message: 'Unknown search provider' },
)), async (c) => {
  const policy = c.req.valid('json')
  // Logged because trust decides which providers see a locked space's queries.
  const trusted = Object.entries(policy.providers).filter(([, p]) => p.enabled && p.trustedForLocked).map(([id]) => id)
  log.info(`  [admin] search policy saved by ${c.get('userId')} — fusion=${policy.fusion}, trusted for locked spaces: ${trusted.join(', ') || 'none'}`)
  await saveSearchPolicy(policy)
  return c.json({ ok: true })
})

adminRouter.delete('/search', async (c) => {
  log.info(`  [admin] search policy reset to env defaults by ${c.get('userId')}`)
  await resetSearchPolicy()
  return c.json({ ok: true })
})

adminRouter.get('/users', async (c) => {
  const list = await db.select({
    id: users.id,
    email: users.email,
    name: users.name,
    role: users.role,
    createdAt: users.createdAt,
  }).from(users)
  return c.json(list)
})

adminRouter.patch('/users/:id', zValidator('json', z.object({ role: z.enum(['user', 'admin']) })), async (c) => {
  const { id } = c.req.param()
  const { role } = c.req.valid('json')
  if (id === c.get('userId')) return c.json({ error: 'Cannot change your own role' }, 400)
  await db.update(users).set({ role, updatedAt: new Date() }).where(eq(users.id, id))
  // Their existing cookie carries the old role — invalidate it so the change takes effect now.
  await bumpTokenVersion(id)
  return c.json({ ok: true })
})

/** Issues a temporary password for a locked-out user. Returned once, in the response body —
 *  the admin passes it on out-of-band, and the user is forced to replace it at next login. */
adminRouter.post('/users/:id/reset-password', async (c) => {
  const { id } = c.req.param()
  const cred = await db.select().from(authCredentials).where(eq(authCredentials.userId, id)).get()
  if (!cred) return c.json({ error: 'Not found' }, 404)

  const tempPassword = generateTempPassword()
  await db.update(authCredentials)
    .set({ passwordHash: await hashPassword(tempPassword), mustChangePassword: true })
    .where(eq(authCredentials.userId, id))
  // Any session they still have open must not survive an admin-forced reset.
  await bumpTokenVersion(id)

  log.info(`  [admin] password reset for user ${id} by ${c.get('userId')}`)
  return c.json({ tempPassword })
})

/** Deleting a user takes everything of theirs that the schema cannot.
 *
 *  `db.delete(users)` cascades the tables with foreign keys — sessions, messages, uploads, spaces,
 *  memories. It reaches none of the vec0 tables, which cannot carry one, nor `chat_chunk_meta` and
 *  `file_chunk_meta`, which hold a verbatim copy of every conversation and document. Nor the PNGs
 *  on disk. Deleting the account has to mean deleting the data, so this mirrors what the chat,
 *  file and space delete routes each already do for their own scope. */
adminRouter.delete('/users/:id', async (c) => {
  const { id } = c.req.param()
  if (id === c.get('userId')) return c.json({ error: 'Cannot delete yourself' }, 400)

  // Collected before the cascade, while the rows that name them still exist.
  const sessionIds = (await db.select({ id: chatSessions.id }).from(chatSessions)
    .where(eq(chatSessions.userId, id)).all()).map(r => r.id)
  const fileIds = (await db.select({ id: uploadedFiles.id }).from(uploadedFiles)
    .where(eq(uploadedFiles.userId, id)).all()).map(r => r.id)
  // Space and user memories share memory_embeddings, keyed by memory id, so one list covers both.
  const memoryIds = [
    ...(await db.select({ id: spaceMemories.id }).from(spaceMemories)
      .innerJoin(spaces, eq(spaceMemories.spaceId, spaces.id))
      .where(eq(spaces.userId, id)).all()).map(r => r.id),
    ...(await db.select({ id: userMemories.id }).from(userMemories)
      .where(eq(userMemories.userId, id)).all()).map(r => r.id),
  ]
  for (const sessionId of sessionIds) deindexSession(sessionId)
  for (const fileId of fileIds) deleteFileChunks(fileId)
  deleteMemoryEmbeddings(memoryIds)
  // The whole folder, not the images their messages happen to reference: anything already
  // orphaned by a regenerate or an aborted turn would otherwise survive the account itself.
  await deleteUserImages(id)

  await db.delete(users).where(eq(users.id, id))
  log.info(`  [admin] deleted user ${id} by ${c.get('userId')} — ${sessionIds.length} chat(s), ${fileIds.length} file(s), ${memoryIds.length} memor${memoryIds.length === 1 ? 'y' : 'ies'}`)
  return c.json({ ok: true })
})

adminRouter.post('/dream/run', async (c) => {
  log.info(`  [dream] manual trigger by user ${c.get('userId')}`)
  runDream().catch(e => log.error('[dream] failed:', e))
  return c.json({ ok: true })
})

adminRouter.get('/models-test', async (c) => {
  type Result = { role: string; model: string; ok: boolean; ms: number; info: string }
  const results: Result[] = []

  async function testChat(role: string, modelName: string, getModel: () => ReturnType<typeof getChatModel>, maxTokens = 50) {
    results.push({ role, model: modelName, ...await probeChat(getModel(), maxTokens) })
  }

  async function testEmbed(modelName: string) {
    const t = performance.now()
    try {
      const { embedding } = await embed({ model: getEmbeddingModel(), value: 'hello world' })
      results.push({ role: 'embed', model: modelName, ok: true, ms: Math.round(performance.now() - t), info: `dim=${embedding.length}` })
    } catch (e: unknown) {
      results.push({ role: 'embed', model: modelName, ok: false, ms: Math.round(performance.now() - t), info: String(e instanceof Error ? e.message : e).slice(0, 120) })
    }
  }

  const thinking = modelTarget('thinking')
  const rerankModel = envString('RERANK_MODEL')

  await testChat('chat', modelTarget('chat').model, getChatModel)
  await testChat('small', modelTarget('small').model, getSmallModel)
  if (thinking.configured) {
    await testChat('thinking', thinking.model, getThinkingModel, 2000)
  } else {
    results.push({ role: 'thinking', model: '(not configured — uses chat)', ok: true, ms: 0, info: 'skipped' })
  }
  await testEmbed(modelTarget('embed').model)

  if (rerankEnabled() && rerankModel) {
    const t = performance.now()
    try {
      const docs = ['Paris is the capital of France', 'Berlin is the capital of Germany']
      const indices = await rerank('capital of France', docs, 2)
      const ok = indices[0] === 0
      results.push({ role: 'rerank', model: rerankModel, ok, ms: Math.round(performance.now() - t), info: ok ? `top result correct` : `unexpected order: ${indices}` })
    } catch (e: unknown) {
      results.push({ role: 'rerank', model: rerankModel, ok: false, ms: Math.round(performance.now() - t), info: String(e instanceof Error ? e.message : e).slice(0, 120) })
    }
  } else {
    results.push({ role: 'rerank', model: '(not configured)', ok: true, ms: 0, info: 'skipped' })
  }

  return c.json(results)
})

adminRouter.get('/llm-catalogue', async (c) => {
  const catalogue = await loadCatalogue()
  const envName = (role: DefaultModelRole) => { const t = envModelTarget(role); return t.configured ? displayName(t) : null }
  return c.json({
    catalogue, keys: keyStatus(catalogue), defaults: loadDefaultModels(),
    // What each role runs on without an admin choice; null borrows the chat model.
    envModels: { chat: envName('chat'), thinking: envName('thinking'), small: envName('small') },
  })
})

adminRouter.put('/llm-catalogue', zValidator('json', catalogueSchema), async (c) => {
  const catalogue = c.req.valid('json')
  const broken = brokenDefault(catalogue, loadDefaultModels())
  if (broken) return c.json({ error: `${broken}. Choose another default first.` }, 409)
  // Logged because the catalogue decides which outside services may receive users' prompts.
  const enabled = catalogue.providers.filter(p => p.enabled).map(p => `${p.id} (${p.baseURL})`)
  log.info(`  [admin] LLM catalogue saved by ${c.get('userId')} — ${catalogue.models.length} model(s), enabled providers: ${enabled.join(', ') || 'none'}`)
  await saveCatalogue(catalogue)
  return c.json({ ok: true })
})

/** Sets the default models; a role left out goes back to env. Applies to the next call, without a restart. */
adminRouter.put('/default-models', zValidator('json', defaultModelsSchema), async (c) => {
  const defaults = c.req.valid('json')
  const broken = brokenDefault(await loadCatalogue(), defaults)
  if (broken) return c.json({ error: broken }, 400)
  await saveDefaultModels(defaults)
  log.info(`  [admin] default models set by ${c.get('userId')} — ${Object.entries(defaults).map(([r, m]) => `${r}=${m}`).join(', ') || 'all from env'}`)
  return c.json({ ok: true })
})

/** What a saved provider offers. Never an unsaved one: its URL would be sent the key before validation. */
adminRouter.post('/llm-catalogue/list', zValidator('json', z.object({ providerId: z.string() })), async (c) => {
  const { providerId } = c.req.valid('json')
  const provider = (await loadCatalogue()).providers.find(p => p.id === providerId)
  if (!provider) return c.json({ error: 'Save the provider first' }, 404)
  try {
    return c.json({ models: await listProviderModels(provider) })
  } catch (e) {
    log.warn(`  [admin] listing models of ${provider.id} failed:`, e)
    return c.json({ error: `Could not list models: ${e instanceof Error ? e.message : String(e)}` }, 502)
  }
})

// Reasoning models spend output tokens before answering, so the probe allows some room for that.
const CLOUD_PROBE_MAX_TOKENS = 1000

/** Tests one saved catalogue model with a tiny request; unsaved edits are not tested. */
adminRouter.post('/llm-catalogue/test', zValidator('json', z.object({ modelId: z.string() })), async (c) => {
  const { modelId } = c.req.valid('json')
  const target = cloudTarget(await loadCatalogue(), modelId)
  if (!target) return c.json({ ok: false, ms: 0, info: 'Not in the saved catalogue, or its API key env var is not set' } satisfies ProbeResult)
  log.info(`  [admin] testing cloud model ${modelId} (${target.model}) at ${target.baseURL}`)
  // Metered like any other call: the probe is paid for, and counts towards the provider's cap.
  const metered = { ...target, onUsage: meteredUsage(c.get('userId'), target.entry, target.source, { endpoint: target }) }
  return c.json(await probeChat(languageModel(metered), Math.min(target.entry.maxOutputTokens, CLOUD_PROBE_MAX_TOKENS)))
})

/** Cloud access of every user who has any, and this month's spend per user and provider. */
adminRouter.get('/llm-usage', (c) =>
  c.json({ month: monthKey(), access: allLlmAccess(), usage: monthlyLlmUsage() }))

adminRouter.put('/users/:id/llm-access', zValidator('json', z.object({
  cloudEnabled: z.boolean(),
  budgets: z.record(z.string(), z.number().min(0).max(1_000_000)),
})), async (c) => {
  const { id } = c.req.param()
  const access = c.req.valid('json')
  if (!await db.select({ id: users.id }).from(users).where(eq(users.id, id)).get()) return c.json({ error: 'Not found' }, 404)
  const known = new Set((await loadCatalogue()).providers.map(p => p.id))
  const unknown = Object.keys(access.budgets).filter(p => !known.has(p))
  if (unknown.length) return c.json({ error: `Unknown provider: ${unknown.join(', ')}` }, 400)
  setLlmAccess(id, access)
  const grants = Object.entries(access.budgets).map(([p, b]) => `${p}=${b}`).join(', ') || 'none'
  log.info(`  [admin] cloud access for user ${id} set by ${c.get('userId')} — ${access.cloudEnabled ? 'enabled' : 'disabled'}, budgets: ${grants}`)
  return c.json({ ok: true })
})

adminRouter.post('/reindex-chats', async (c) => {
  const sessions = await db.select({ id: chatSessions.id }).from(chatSessions)
  log.info(`[admin] reindex-chats triggered: ${sessions.length} sessions`)
  ;(async () => {
    let done = 0, failed = 0
    for (const { id } of sessions) {
      try { await indexSession(id); done++ }
      catch (e) { failed++; log.error(`[admin] reindex-chats failed for session ${id}:`, e) }
    }
    log.info(`[admin] reindex-chats complete: ${done} ok, ${failed} failed`)
  })().catch(e => log.error('[admin] reindex-chats error:', e))
  return c.json({ ok: true, sessions: sessions.length })
})

adminRouter.post('/invites', rateLimitByUser(inviteLimiter, 'invites'), zValidator('json', z.object({ email: z.string().email().optional() })), async (c) => {
  const { email } = c.req.valid('json')
  const id = randomUUID()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
  await db.insert(invites).values({ id, createdBy: c.get('userId'), email: email ?? null, createdAt: now, expiresAt })
  return c.json({ token: id, expiresAt })
})

adminRouter.get('/invites', async (c) => {
  const rows = await db.select().from(invites).orderBy(desc(invites.createdAt))
  return c.json(rows.map(i => ({
    token: i.id,
    email: i.email,
    createdAt: i.createdAt,
    expiresAt: i.expiresAt,
    usedAt: i.usedAt,
  })))
})

adminRouter.delete('/invites/:token', async (c) => {
  const { token } = c.req.param()
  const invite = await db.select().from(invites).where(eq(invites.id, token)).get()
  if (!invite) return c.json({ error: 'Not found' }, 404)
  await db.delete(invites).where(eq(invites.id, token))
  return c.json({ ok: true })
})
