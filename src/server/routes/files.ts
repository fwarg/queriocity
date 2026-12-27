import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { generateText } from 'ai'
import { db, sqlite, uploadedFiles, spaceFiles, spaces, customTemplates, chatSessions } from '../lib/db.ts'
import { attachmentCeilingChars } from '../lib/context-limits.ts'
import { relatedMinSimilarity, relatedMinRelevance, topicMinSimilarity } from '../lib/rag-settings.ts'
import { MAX_TOPIC_RESOURCES, nameTopic, noteMap, topicMap } from '../lib/files/topics.ts'
import { and, eq, sql } from 'drizzle-orm'
import { ingestFile, extractFileText, isUsableText, contentMatchesType, ACCEPTED_MIME_TYPES, SNIFF_BYTES } from '../lib/files/ingest.ts'
import { saveNote, renameResource, addSeeAlso, unlinkDeleted } from '../lib/files/notes.ts'
import { relatedResources } from '../lib/files/related.ts'
import { globalGraph, linkCounts, localGraph } from '../lib/files/graph.ts'
import { addTagToResources, deleteTag, listTags, MAX_TAG_CHARS, renameTag, resourceTagList, setResourceTags, tagsByResource } from '../lib/files/tags.ts'
import { suggestedTags } from '../lib/files/tag-suggestions.ts'
import { proposeTagTidy } from '../lib/files/tag-tidy.ts'
import { linksOf } from '../lib/files/links.ts'
import { exportVault } from '../lib/files/obsidian-export.ts'
import { acceptLink, dismissLink, suggestLinks } from '../lib/files/link-suggest.ts'
import { proposeSplit } from '../lib/files/note-split.ts'
import { notesSavedFrom, restoreRevision } from '../lib/files/agent-notes.ts'
import { noteRevisions } from '../lib/files/note-revisions.ts'
import { collectResourceText } from '../lib/files/resource-context.ts'
import { storedDigests } from '../lib/files/collection-digests.ts'
import { confidentialSql, readsConfidential } from '../lib/files/confidential.ts'
import { operationPrompt, transformPrompt, TRANSFORM_MAX_CHARS, TRANSFORM_OPERATIONS } from '../lib/files/transforms.ts'
import { NOTE_STATUSES } from '../../shared/note-trust.ts'
import { getChatModel } from '../lib/llm.ts'
import { authMiddleware, type AppEnv } from '../middleware/auth.ts'
import { fetchUrl, urlLabel } from '../lib/fetch-url.ts'
import { rateLimitByUser, ingestLimiter, suggestLimiter } from '../lib/rate-limit.ts'
import { deleteFileChunks } from '../lib/vector-cleanup.ts'
import { log } from '../lib/log.ts'
import { epochSeconds } from '../lib/epoch.ts'

export const filesRouter = new Hono<AppEnv>()

filesRouter.use('*', authMiddleware)

/** What a resource needs to be shown as a link to another: its name, and the icon its kind and origin pick. */
const RESOURCE_LINK_COLUMNS = { id: uploadedFiles.id, filename: uploadedFiles.filename, kind: uploadedFiles.kind, origin: uploadedFiles.origin }

const MAX_SIZE = 50 * 1024 * 1024 // 50 MB
const TOO_LARGE = 'File too large (max 50 MB)'
// Multipart framing around the file; bodyLimit counts the whole request.
const MULTIPART_OVERHEAD = 64 * 1024

/** Throttles and caps the body before parseBody buffers it — the size check on the parsed File
 *  alone runs only after the whole request is already in memory. */
const uploadGuard = (label: string) => [
  rateLimitByUser(ingestLimiter, label),
  bodyLimit({ maxSize: MAX_SIZE + MULTIPART_OVERHEAD, onError: c => c.json({ error: TOO_LARGE }, 413) }),
] as const

/** The multipart `file` field, or the error response when it is missing, too large or of a type we
 *  cannot ingest. The type is the one the client declared, checked against the file's first bytes. */
async function readUpload(c: Context<AppEnv>): Promise<File | Response> {
  const file = (await c.req.parseBody())['file']
  if (!(file instanceof File)) return c.json({ error: 'No file provided' }, 400)
  if (file.size > MAX_SIZE) return c.json({ error: TOO_LARGE }, 413)
  if (!ACCEPTED_MIME_TYPES.has(file.type.split(';')[0].trim())) {
    return c.json({ error: `Unsupported file type: ${file.type}. Accepted: PDF, plain text, Markdown, CSV, HTML, images.` }, 400)
  }
  if (!contentMatchesType(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()), file.type)) {
    return c.json({ error: `The file's contents do not match its type (${file.type}).` }, 400)
  }
  return file
}

filesRouter.post('/upload', ...uploadGuard('upload'), async (c) => {
  const userId = c.get('userId')
  const file = await readUpload(c)
  if (file instanceof Response) return file

  const buffer = await file.arrayBuffer()
  log.info(`\n━━━ [upload] "${file.name}"  type=${file.type}  size=${(file.size / 1024).toFixed(0)}KB`)
  try {
    const fileId = await ingestFile(buffer, file.name, file.type, userId)
    log.info(`  [upload] done → fileId=${fileId}`)
    return c.json({ fileId, filename: file.name })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Upload failed'
    log.error(`  [upload] failed: ${msg}`)
    return c.json({ error: msg }, 400)
  }
})

filesRouter.post('/ingest-url', rateLimitByUser(ingestLimiter, 'ingest-url'), async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json() as { url?: string }
  const url = body.url?.trim()
  if (!url) return c.json({ error: 'No URL provided' }, 400)
  try { new URL(url) } catch { return c.json({ error: 'Invalid URL' }, 400) }
  log.info(`\n━━━ [ingest-url] ${url}`)

  const fetched = await fetchUrl(url)
  if (!fetched.ok) return c.json({ error: `Could not fetch URL: ${fetched.error}` }, 400)
  const text = fetched.text
  const filename = urlLabel(url)

  const buffer = new TextEncoder().encode(text).buffer as ArrayBuffer
  try {
    // The address itself, not the label derived from it: urlLabel() drops the scheme and
    // truncates, so it cannot be turned back into something fetchable.
    const fileId = await ingestFile(buffer, filename, 'text/plain', userId, url)
    log.info(`  [ingest-url] done → fileId=${fileId}`)
    return c.json({ fileId, filename }, 201)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Ingest failed'
    return c.json({ error: msg }, 400)
  }
})


filesRouter.post('/extract', ...uploadGuard('extract'), async (c) => {
  const file = await readUpload(c)
  if (file instanceof Response) return file
  const maxChars = await attachmentCeilingChars()
  const buffer = await file.arrayBuffer()
  log.info(`\n━━━ [extract] "${file.name}"  type=${file.type}  size=${(file.size / 1024).toFixed(0)}KB`)
  const text = await extractFileText(buffer, file.type)
  if (!isUsableText(text)) {
    return c.json({ error: 'Could not extract readable text from this file. It may be corrupted or in an unsupported encoding.' }, 400)
  }
  log.info(`  [extract] done → ${text.length} chars`)
  // Says when the text was cut, so the client can offer the library instead of a silent loss.
  return c.json({ filename: file.name, content: text.slice(0, maxChars), truncated: text.length > maxChars, totalChars: text.length })
})

filesRouter.get('/', async (c) => {
  const userId = c.get('userId')
  const files = await db.select({
    id: uploadedFiles.id,
    filename: uploadedFiles.filename,
    mimeType: uploadedFiles.mimeType,
    size: uploadedFiles.size,
    kind: uploadedFiles.kind,
    summary: uploadedFiles.summary,
    topics: uploadedFiles.topics,
    origin: uploadedFiles.origin,
    generatedBy: uploadedFiles.generatedBy,
    verifiedAt: uploadedFiles.verifiedAt,
    editedAt: uploadedFiles.editedAt,
    status: uploadedFiles.status,
    // Confidential by its own flag or a confidential collection's: what the list marks.
    confidential: sql<number>`CASE WHEN ${sql.raw(confidentialSql('uploaded_files.id'))} THEN 1 ELSE 0 END`,
    createdAt: uploadedFiles.createdAt,
    updatedAt: uploadedFiles.updatedAt,
  }).from(uploadedFiles).where(eq(uploadedFiles.userId, userId))

  // Space tags come with the list rather than per row: they are what the library is filtered by,
  // and one grouped query beats one request per resource. Scoped through the resources this user
  // owns, so a space someone else tagged the same file to cannot leak in.
  const tags = await db.select({
    fileId: spaceFiles.fileId,
    id: spaces.id,
    name: spaces.name,
  })
    .from(spaceFiles)
    .innerJoin(spaces, eq(spaces.id, spaceFiles.spaceId))
    .innerJoin(uploadedFiles, eq(uploadedFiles.id, spaceFiles.fileId))
    .where(eq(uploadedFiles.userId, userId))

  const byFile = new Map<string, Array<{ id: string; name: string }>>()
  for (const tag of tags) {
    const list = byFile.get(tag.fileId) ?? []
    list.push({ id: tag.id, name: tag.name })
    byFile.set(tag.fileId, list)
  }
  const userTags = tagsByResource(userId)
  const links = linkCounts(userId)

  return c.json(files.map(f => ({
    ...f,
    topics: parseTopics(f.topics),
    tags: userTags.get(f.id) ?? [],
    linkCount: links.get(f.id) ?? 0,
    spaces: byFile.get(f.id) ?? [],
    createdAt: epochSeconds(f.createdAt),
    updatedAt: epochSeconds(f.updatedAt),
    verifiedAt: epochSeconds(f.verifiedAt),
    editedAt: epochSeconds(f.editedAt),
  })))
})

/** Drizzle hands back a `Date` for a timestamp column, and `c.json` renders that as an ISO string —
 *  which the client multiplies by 1000 and gets `Invalid Date`. Every other route converts here
 *  rather than in the client, so this one does too. */

/** Topics are stored as a JSON array. A hand-edited or half-written value must not break the list,
 *  which is the one screen a user would go to in order to delete the offending resource. */
function parseTopics(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : []
  } catch { return [] }
}

/** The resource if this user owns it, else undefined — every per-resource route starts here. */
const ownedResource = (id: string, userId: string) =>
  db.select().from(uploadedFiles)
    .where(and(eq(uploadedFiles.id, id), eq(uploadedFiles.userId, userId))).get()

const tagList = z.array(z.string().max(MAX_TAG_CHARS)).max(50)

const noteBody = z.object({
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(100_000),
  tags: tagList.optional(),
  reviewed: z.boolean(),
  status: z.enum(NOTE_STATUSES),
})

filesRouter.post('/notes', zValidator('json', noteBody.partial({ tags: true, reviewed: true, status: true }).extend({
  author: z.enum(['human', 'model']).optional(),
  model: z.string().max(200).optional(),
  derivedFrom: z.string().optional(),
  originSessionId: z.string().optional(),
  originMessageId: z.string().optional(),
})), async (c) => {
  const userId = c.get('userId')
  try {
    const id = await saveNote(userId, c.req.valid('json'))
    return c.json({ id }, 201)
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Could not save note' }, 400)
  }
})

filesRouter.patch('/notes/:id', zValidator('json', noteBody.partial().extend({ author: z.enum(['human', 'model']).optional() })), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const patch = c.req.valid('json')

  const existing = await ownedResource(id, userId)
  if (!existing) return c.json({ error: 'Not found' }, 404)
  if (existing.kind !== 'note') return c.json({ error: 'Only notes can be edited' }, 400)

  try {
    await saveNote(userId, {
      id,
      title: patch.title ?? existing.filename,
      body: patch.body ?? existing.body ?? '',
      tags: patch.tags,
      author: patch.author,
      reviewed: patch.reviewed,
      status: patch.status,
      // This route is the editor and the trust actions: a changed text is the owner's edit.
      edited: true,
    })
    return c.json({ ok: true })
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Could not save note' }, 400)
  }
})

/** The user's tags with direct counts, for autocomplete and the tag tree. Registered before the
 *  `/:id` routes, which would otherwise take `tags` for an id. */
/** The topic map: the caller's notes (or, with `scope=all`, every resource) grouped by content. */
filesRouter.get('/topics', zValidator('query', z.object({
  threshold: z.coerce.number().min(0).max(1).optional(),
  scope: z.enum(['notes', 'all']).optional(),
})), async (c) => {
  const { threshold, scope } = c.req.valid('query')
  return c.json(topicMap(c.get('userId'), threshold ?? await topicMinSimilarity(), { includeFiles: scope === 'all' }))
})

/** The note map: every note (or one topic's) with lines to its most similar notes and its links. */
filesRouter.get('/topics/notes', zValidator('query', z.object({
  threshold: z.coerce.number().min(0).max(1).optional(),
  scope: z.enum(['notes', 'all']).optional(),
  topic: z.string().max(64).optional(),
})), async (c) => {
  const { threshold, scope, topic } = c.req.valid('query')
  const map = noteMap(c.get('userId'), threshold ?? await topicMinSimilarity(), { includeFiles: scope === 'all', topic })
  // The topic is gone when the notes changed since the map was drawn; the client reloads it.
  return map ? c.json(map) : c.json({ error: 'Not found' }, 404)
})

/** Names one topic (cached by its members). */
filesRouter.post('/topics/name', rateLimitByUser(suggestLimiter, 'topic-name'), zValidator('json', z.object({ ids: z.array(z.string()).min(1).max(MAX_TOPIC_RESOURCES) })), async (c) => {
  try {
    return c.json(await nameTopic(c.get('userId'), c.req.valid('json').ids))
  } catch {
    return c.json({ error: 'Not found' }, 404)
  }
})

/** Adds a tag to several resources at once, keeping their other tags. */
filesRouter.post('/tags/bulk', zValidator('json', z.object({
  path: z.string().min(1).max(MAX_TAG_CHARS),
  ids: z.array(z.string()).min(1).max(MAX_TOPIC_RESOURCES),
})), (c) => {
  const { path, ids } = c.req.valid('json')
  return c.json({ tagged: addTagToResources(c.get('userId'), ids, path) })
})

/** The caller's library as an Obsidian vault (zip of markdown files), optionally with chats and
 *  images, or as an OKF bundle. */
filesRouter.get('/export/obsidian', async (c) => {
  // `?full=1` adds chats and generated images; `?okf=1` writes the OKF flavour.
  const okf = c.req.query('okf') === '1'
  const zip = await exportVault(c.get('userId'), { full: c.req.query('full') === '1', okf })
  const stamp = new Date().toISOString().slice(0, 10)
  return c.body(zip.buffer as ArrayBuffer, 200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="queriocity-${okf ? 'okf' : 'vault'}-${stamp}.zip"`,
  })
})

/** The whole library's explicit connections, optionally narrowed to a tag subtree or a space. */
filesRouter.get('/graph', zValidator('query', z.object({
  tag: z.string().max(MAX_TAG_CHARS).optional(),
  space: z.string().optional(),
  chats: z.enum(['0', '1']).optional(),
})), (c) => {
  const { tag, space, chats } = c.req.valid('query')
  return c.json(globalGraph(c.get('userId'), { tag: tag || undefined, spaceId: space || undefined, includeChats: chats === '1' }))
})

filesRouter.get('/tags', (c) => c.json(listTags(c.get('userId'))))

/** Proposed renames that tidy the tag tree; nothing changes until each is applied as a rename. */
filesRouter.post('/tags/tidy', rateLimitByUser(suggestLimiter, 'tags-tidy'), async (c) => {
  try {
    return c.json({ changes: await proposeTagTidy(c.get('userId')) })
  } catch (e) {
    log.warn(`  [tags] tidy failed: ${e instanceof Error ? e.message : e}`)
    return c.json({ error: 'Could not propose tag changes' }, 502)
  }
})

/** Rename a tag and everything under it; an existing target merges. */
filesRouter.patch('/tags', zValidator('json', z.object({
  from: z.string().min(1).max(MAX_TAG_CHARS),
  to: z.string().min(1).max(MAX_TAG_CHARS),
})), (c) => {
  const { from, to } = c.req.valid('json')
  try {
    return c.json({ moved: renameTag(c.get('userId'), from, to) })
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Could not rename tag' }, 400)
  }
})

/** Remove a tag and everything under it from every resource. */
filesRouter.delete('/tags', zValidator('query', z.object({ path: z.string().min(1).max(MAX_TAG_CHARS) })), (c) =>
  c.json({ deleted: deleteTag(c.get('userId'), c.req.valid('query').path) }))

/** Replace a resource's tags — any kind of resource, not only notes. */
filesRouter.put('/:id/tags', zValidator('json', z.object({ tags: tagList })), async (c) => {
  const userId = c.get('userId')
  const resource = await ownedResource(c.req.param('id'), userId)
  if (!resource) return c.json({ error: 'Not found' }, 404)
  return c.json({ tags: setResourceTags(userId, resource.id, c.req.valid('json').tags) })
})

/** Resources similar in content, from the stored chunk vectors — suggestions, never applied. */
filesRouter.get('/:id/related', async (c) => {
  const userId = c.get('userId')
  const resource = await ownedResource(c.req.param('id'), userId)
  if (!resource) return c.json({ error: 'Not found' }, 404)
  const [minSimilarity, minRelevance] = await Promise.all([relatedMinSimilarity(), relatedMinRelevance()])
  return c.json(await relatedResources(userId, resource.id, { minSimilarity, minRelevance }))
})

/** Proposes how to split a long answer or note into several short ones; nothing is saved. */
filesRouter.post('/split', rateLimitByUser(suggestLimiter, 'note-split'), zValidator('json', z.object({
  title: z.string().max(500),
  body: z.string().min(1).max(200_000),
  /** How the user wants it split, after a proposal they did not like. */
  hint: z.string().max(500).optional(),
})), async (c) => {
  const { title, body, hint } = c.req.valid('json')
  try {
    return c.json(await proposeSplit(title, body, hint, listTags(c.get('userId'))))
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Could not split' }, 422)
  }
})

/** Links the small model proposes for a note, picked from its similar resources. */
filesRouter.get('/:id/link-suggestions', rateLimitByUser(suggestLimiter, 'link-suggestions'), async (c) => {
  const userId = c.get('userId')
  const [minSimilarity, minRelevance] = await Promise.all([relatedMinSimilarity(), relatedMinRelevance()])
  try {
    return c.json(await suggestLinks(userId, c.req.param('id'), { minSimilarity, minRelevance }))
  } catch {
    return c.json({ error: 'Not found' }, 404)
  }
})

/** Accepts a suggestion: links the phrase in place, or under `heading` when there is none. */
filesRouter.post('/:id/link-suggestions/accept', zValidator('json', z.object({
  targetId: z.string(),
  phrase: z.string().max(200).nullable(),
  heading: z.string().min(1).max(60),
})), async (c) => {
  const { targetId, phrase, heading } = c.req.valid('json')
  try {
    await acceptLink(c.get('userId'), c.req.param('id'), targetId, phrase, heading)
    return c.json({ ok: true })
  } catch {
    return c.json({ error: 'Not found' }, 404)
  }
})

/** Turns a suggestion down for good. */
filesRouter.post('/:id/link-suggestions/dismiss', zValidator('json', z.object({ targetId: z.string() })), (c) => {
  try {
    dismissLink(c.get('userId'), c.req.param('id'), c.req.valid('json').targetId)
    return c.json({ ok: true })
  } catch {
    return c.json({ error: 'Not found' }, 404)
  }
})

/** The resource's explicit neighbourhood — links, derivations, chat of origin — to 1 or 2 hops. */
filesRouter.get('/:id/graph', zValidator('query', z.object({ depth: z.coerce.number().int().min(1).max(2).default(1) })), async (c) => {
  const userId = c.get('userId')
  const resource = await ownedResource(c.req.param('id'), userId)
  if (!resource) return c.json({ error: 'Not found' }, 404)
  return c.json(localGraph(userId, resource.id, c.req.valid('query').depth))
})

/** Link note `:id` to `targetId` under a "See also" heading, given in the reader's language. */
filesRouter.post('/:id/see-also', rateLimitByUser(suggestLimiter, 'see-also'), zValidator('json', z.object({
  targetId: z.string().min(1),
  heading: z.string().trim().min(1).max(60),
})), async (c) => {
  const { targetId, heading } = c.req.valid('json')
  try {
    await addSeeAlso(c.get('userId'), c.req.param('id'), targetId, heading)
    return c.json({ ok: true })
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Could not add the link' }, 404)
  }
})

/** Renames any resource — an uploaded file and an ingested URL as much as a note.
 *
 *  A filename here is a *title*: nothing writes it to disk or reads an extension from it, and it is
 *  the label the Resources list shows and every retrieval citation carries. So `report_final_v3.pdf`
 *  or `github.com/lfnovo/open-notebook` can be given a name that says what the thing is, and future
 *  citations say it too. Answers already stored keep the name they cited at the time.
 *
 *  No re-indexing: the chunk text is untouched, so the vectors still describe the same content. */
filesRouter.patch('/:id', zValidator('json', z.object({
  // Trimmed before the length check, not after: `min(1)` accepts "   ", and trimming afterwards
  // then writes an empty title — a resource with no name anywhere in the list or its citations.
  filename: z.string().trim().min(1).max(200),
})), async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const { filename } = c.req.valid('json')

  const resource = await ownedResource(id, userId)
  if (!resource) return c.json({ error: 'Not found' }, 404)

  await renameResource(userId, id, resource.filename, filename)
  return c.json({ ok: true })
})

/** Whether a resource is confidential (as the list reports it), its own flag, and the confidential
 *  collections that make it so whatever that flag says (lib/files/confidential.ts). */
function confidentiality(own: boolean, tagged: Array<{ name: string; kind: string; offline: boolean }>) {
  const confidentialVia = tagged.filter(s => s.kind === 'collection' && s.offline).map(s => s.name)
  return { confidential: own || confidentialVia.length > 0, confidentialOwn: own, confidentialVia }
}

/** Marks a resource confidential or not. Removable at any time: chats that read it are locked and stay so. */
filesRouter.patch('/:id/confidential', zValidator('json', z.object({ confidential: z.boolean() })), async (c) => {
  const userId = c.get('userId')
  const resource = await ownedResource(c.req.param('id'), userId)
  if (!resource) return c.json({ error: 'Not found' }, 404)
  const { confidential } = c.req.valid('json')
  await db.update(uploadedFiles).set({ confidential }).where(eq(uploadedFiles.id, resource.id))
  log.info(`  [confidential] resource ${resource.id} ${confidential ? 'marked' : 'unmarked'}`)
  return c.json({ ok: true })
})

filesRouter.get('/:id', async (c) => {
  const userId = c.get('userId')
  const resource = await ownedResource(c.req.param('id'), userId)
  if (!resource) return c.json({ error: 'Not found' }, 404)

  const tagged = await db.select({ id: spaces.id, name: spaces.name, kind: spaces.kind, offline: spaces.offline })
    .from(spaceFiles)
    .innerJoin(spaces, eq(spaces.id, spaceFiles.spaceId))
    .where(eq(spaceFiles.fileId, resource.id))
  const taggedSpaces = tagged.map(({ id, name }) => ({ id, name }))

  // The chunks rather than a reassembled document: they overlap, so joining them repeats a sentence
  // at every seam, and they are what retrieval actually returns — which is the thing worth seeing
  // when a PDF or a transcript has extracted badly.
  const chunks = sqlite.prepare(`
    SELECT content FROM file_chunk_meta WHERE file_id = ?
    ORDER BY CAST(substr(chunk_id, instr(chunk_id, ':') + 1) AS INTEGER)
  `).all(resource.id) as Array<{ content: string }>

  // Provenance both ways: what this note was transformed from, and what has been transformed out of
  // it. Ownership is already established by `resource`, and derived_from can only point at a
  // resource the same user owns, so neither query needs its own user filter.
  const source = resource.derivedFrom
    ? await db.select(RESOURCE_LINK_COLUMNS)
        .from(uploadedFiles).where(eq(uploadedFiles.id, resource.derivedFrom)).get()
    : undefined
  const derived = await db.select(RESOURCE_LINK_COLUMNS)
    .from(uploadedFiles).where(eq(uploadedFiles.derivedFrom, resource.id))

  // Resolved on read and owner-checked: a deleted chat leaves the id behind and simply shows nothing.
  const originChat = resource.originSessionId
    ? await db.select({ id: chatSessions.id, title: chatSessions.title }).from(chatSessions)
        .where(and(eq(chatSessions.id, resource.originSessionId), eq(chatSessions.userId, userId))).get()
    : undefined
  const tags = resourceTagList(resource.id)

  return c.json({
    ...linksOf(userId, resource.id),
    tags,
    suggestedTags: await suggestedTags(userId, parseTopics(resource.topics), tags),
    originChat: originChat ? { ...originChat, messageId: resource.originMessageId } : null,
    derivedFrom: source ?? null,
    derived,
    notesSaved: notesSavedFrom(resource.id),
    id: resource.id,
    filename: resource.filename,
    mimeType: resource.mimeType,
    size: resource.size,
    kind: resource.kind,
    body: resource.body,
    summary: resource.summary,
    topics: parseTopics(resource.topics),
    origin: resource.origin,
    generatedBy: resource.generatedBy,
    verifiedAt: epochSeconds(resource.verifiedAt),
    editedAt: epochSeconds(resource.editedAt),
    status: resource.status,
    createdAt: epochSeconds(resource.createdAt),
    updatedAt: epochSeconds(resource.updatedAt),
    spaces: taggedSpaces,
    ...confidentiality(resource.confidential, tagged),
    chunks: chunks.map(ch => ch.content),
    digests: await storedDigests(resource.id),
  })
})

/** A note's earlier versions: what an agent replaced, and what a restore replaced. */
filesRouter.get('/:id/revisions', async (c) => {
  const resource = await ownedResource(c.req.param('id'), c.get('userId'))
  if (!resource) return c.json({ error: 'Not found' }, 404)
  return c.json(noteRevisions(resource.id))
})

filesRouter.post('/:id/revisions/:revisionId/restore', async (c) => {
  const restored = await restoreRevision(c.get('userId'), c.req.param('id'), c.req.param('revisionId'))
  return restored ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404)
})

/** A note's text, for attaching it to a message. Notes only: a file's full text is not stored, and
 *  the overlapping chunks would inject the same passage several times. The paperclip already covers
 *  attaching a document in full. */
filesRouter.get('/:id/text', async (c) => {
  const userId = c.get('userId')
  const resource = await ownedResource(c.req.param('id'), userId)
  if (!resource) return c.json({ error: 'Not found' }, 404)
  if (resource.kind !== 'note') return c.json({ error: 'Only notes can be attached from the library' }, 400)

  const maxChars = await attachmentCeilingChars()
  // `confidential` lets the client ask before attaching it locks the chat; the server locks the turn
  // either way, from the attached id.
  return c.json({ filename: resource.filename, content: (resource.body ?? '').slice(0, maxChars), confidential: readsConfidential({ fileIds: [resource.id] }).length > 0 })
})

filesRouter.post('/:id/transform', rateLimitByUser(suggestLimiter, 'file-transform'), zValidator('json', z.object({
  operation: z.enum(TRANSFORM_OPERATIONS).optional(),
  templateId: z.string().optional(),
})), async (c) => {
  const userId = c.get('userId')
  const { operation, templateId } = c.req.valid('json')
  const resource = await ownedResource(c.req.param('id'), userId)
  if (!resource) return c.json({ error: 'Not found' }, 404)

  const { text: context, chunkCount } = collectResourceText([resource.id], TRANSFORM_MAX_CHARS)
  if (!context) return c.json({ error: 'This resource has no indexed content' }, 400)

  let prompt: string
  if (templateId) {
    const template = await db.select().from(customTemplates)
      .where(and(eq(customTemplates.id, templateId), eq(customTemplates.userId, userId))).get()
    if (!template) return c.json({ error: 'Template not found' }, 404)
    prompt = transformPrompt(template.promptText, context)
  } else if (operation) {
    prompt = operationPrompt(operation, context)
  } else {
    return c.json({ error: 'Pick an operation or a template' }, 400)
  }

  log.info(`\n━━━ [transform] file=${resource.id}  ${operation ?? `template:${templateId}`}  ${chunkCount} chunks  ${context.length} chars`)
  const { text } = await generateText({
    model: getChatModel(),
    prompt,
    abortSignal: AbortSignal.timeout(120_000),
  })
  if (!text.trim()) return c.json({ error: 'Model returned empty response' }, 500)

  return c.json({ content: text.trim() })
})

filesRouter.delete('/:id', async (c) => {
  const userId = c.get('userId')
  const fileId = c.req.param('id')

  const file = await db.select().from(uploadedFiles)
    .where(eq(uploadedFiles.id, fileId)).get()

  if (!file) return c.json({ error: 'Not found' }, 404)
  if (file.userId !== userId) return c.json({ error: 'Forbidden' }, 403)

  // Before the row goes: file_chunk_meta has no foreign key and file_chunks is a vec0 table that
  // cannot have one, so nothing else would ever remove them.
  deleteFileChunks(fileId)
  if (c.req.query('unlink') === '1') await unlinkDeleted(userId, fileId, file.filename)
  // Notes derived from this one keep their text and lose only the link. A database created before
  // notes existed has `derived_from` without its ON DELETE SET NULL — SQLite cannot add a
  // constraint to an existing table — so this is done here rather than left to the schema.
  await db.update(uploadedFiles).set({ derivedFrom: null }).where(eq(uploadedFiles.derivedFrom, fileId))
  await db.delete(uploadedFiles).where(eq(uploadedFiles.id, fileId))

  return c.json({ ok: true })
})
