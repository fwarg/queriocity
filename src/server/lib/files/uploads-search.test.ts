/** Vector search over the library: scoped to the user, space or resource asked for, with
 *  confidential resources left out (and recorded) unless the turn is locked. */
import '../test-support/test-env.ts'
import { describe, expect, test, beforeAll, afterAll } from 'bun:test'
import { startFakeEmbeddings } from '../test-support/fake-embeddings.ts'
import { envOverride } from '../test-support/env-override.ts'
import { db, users, spaces, spaceFiles, sqlite, setAppSetting, EMBED_DIMS } from '../db.ts'
import { embedText } from '../embeddings.ts'
import { ingestFile } from './ingest.ts'
import { searchUploads, searchSpaceFiles, searchFile, aboveSimilarity } from './uploads-search.ts'
import { trackLeftOut } from './confidential.ts'

const ME = 'us-me', OTHER = 'us-other', SPACE = 'us-space'
const ids: Record<string, string> = {}
let server: ReturnType<typeof startFakeEmbeddings>
let restoreEnv: () => void

/** Ingestion refuses text under 50 characters, so every fixture is at least that. */
const text = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer

beforeAll(async () => {
  server = startFakeEmbeddings(EMBED_DIMS)
  restoreEnv = envOverride({ EMBED_BASE_URL: server.baseURL, EMBED_API_KEY: 'test', EMBED_MODEL: 'fake-embed', RERANK_MODEL: '' })
  await setAppSetting('resource_summary', 'false')
  const now = new Date()
  for (const id of [ME, OTHER]) await db.insert(users).values({ id, email: `${id}@test.invalid`, createdAt: now, updatedAt: now })
  ids.bees = await ingestFile(text('Honey bees pollinate apple orchards in spring, every single year.'), 'bees.txt', 'text/plain', ME)
  ids.ships = await ingestFile(text('Container ships cross the Atlantic in winter storms, every single year.'), 'ships.txt', 'text/plain', ME)
  ids.secret = await ingestFile(text('Honey bees pollinate apple orchards, says the confidential budget.'), 'secret.txt', 'text/plain', ME)
  ids.theirs = await ingestFile(text('Honey bees pollinate apple orchards in spring, every single year.'), 'theirs.txt', 'text/plain', OTHER)
  sqlite.prepare('UPDATE uploaded_files SET confidential = 1 WHERE id = ?').run(ids.secret)
  await db.insert(spaces).values({ id: SPACE, name: 'Ships', userId: ME, createdAt: now, updatedAt: now })
  await db.insert(spaceFiles).values({ spaceId: SPACE, fileId: ids.ships })
})
afterAll(() => { server.stop(); restoreEnv() })

const files = (rows: Array<{ fileId: string }>) => [...new Set(rows.map(r => r.fileId))].sort()

describe('searchUploads', () => {
  test("returns only the user's own resources, nearest first", async () => {
    const rows = await searchUploads('honey bees orchards', ME, 5)
    expect(files(rows)).toEqual([ids.bees, ids.ships].sort())
    expect(rows[0].fileId).toBe(ids.bees)
    expect(rows[0].similarity).toBeGreaterThan(rows[rows.length - 1].similarity)
  })

  test('leaves a confidential resource out and records it, or includes it for a locked turn', async () => {
    const leftOut = new Set<string>()
    const rows = await trackLeftOut(leftOut, () => searchUploads('honey bees orchards', ME, 5))
    expect(files(rows)).not.toContain(ids.secret)
    expect([...leftOut]).toEqual([ids.secret])
    expect(files(await searchUploads('honey bees orchards', ME, 5, undefined, undefined, true))).toContain(ids.secret)
  })

  test('kind limits the search to notes or files', async () => {
    expect(await searchUploads('honey bees', ME, 5, undefined, 'note')).toEqual([])
    expect((await searchUploads('honey bees', ME, 5, undefined, 'file')).length).toBeGreaterThan(0)
  })

  test('a floor without a reranker applies rag_min_similarity', async () => {
    await setAppSetting('rag_min_similarity', '0.5')
    try {
      expect(files(await searchUploads('honey bees orchards', ME, 5, 0.1))).toEqual([ids.bees])
    } finally { await setAppSetting('rag_min_similarity', '0') }
  })
})

describe('searchSpaceFiles and searchFile', () => {
  test("a space's search reads only the space's resources", async () => {
    const embedding = await embedText('honey bees orchards', 'query')
    expect(files(await searchSpaceFiles(SPACE, 'honey bees orchards', embedding, 5, true))).toEqual([ids.ships])
  })
  test("a resource's search reads only that resource", async () => {
    const embedding = await embedText('honey bees', 'query')
    expect(files(searchFile(ids.ships, embedding, 3))).toEqual([ids.ships])
    expect(searchFile(ids.secret, embedding, 3)).toEqual([])
  })
})

describe('aboveSimilarity', () => {
  test('keeps rows at or above the floor; a floor of 0 keeps all', () => {
    const rows = [{ similarity: 0.9 }, { similarity: 0.5 }, { similarity: 0.2 }]
    expect(aboveSimilarity(rows, 0.5, 't')).toEqual([{ similarity: 0.9 }, { similarity: 0.5 }])
    expect(aboveSimilarity(rows, 0, 't')).toBe(rows)
  })
})
