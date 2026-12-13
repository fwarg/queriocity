/** What a research turn reads before the model starts: which network legs a locked or attached
 *  turn skips, where a monitor's results come from, and which model researches. */
import { describe, expect, test, beforeAll, afterAll, afterEach } from 'bun:test'
import { startFakeSearxng } from '../test-support/fake-searxng.ts'
import { envOverride } from '../test-support/env-override.ts'
import { db, users, setAppSetting } from '../db.ts'
import { prepareResearch, thinkingFor, toSearxngCategories } from './prepare.ts'
import type { TurnContext } from './context.ts'
import type { ModelTarget } from '../llm.ts'

const U = 'prepare-user'
let searxng: ReturnType<typeof startFakeSearxng>
let restoreEnv: () => void
const chat = { role: 'chat', model: 'chat-model', contextTokens: 32000 } as ModelTarget
const thinking = { role: 'thinking', model: 'thinking-model', contextTokens: 32000 } as ModelTarget

beforeAll(async () => {
  const now = new Date()
  await db.insert(users).values({ id: U, email: `${U}@test.invalid`, createdAt: now, updatedAt: now })
  await setAppSetting('query_reformulation', 'false')
  searxng = startFakeSearxng()
  restoreEnv = envOverride({ SEARXNG_URL: searxng.url, SPEJAREN_URL: '', SEARCH_API_PROVIDER: '', RERANK_MODEL: '' })
})
afterEach(() => { searxng.queries.length = 0 })
afterAll(async () => { searxng.stop(); restoreEnv(); await setAppSetting('query_reformulation', 'true') })

/** A balanced turn by U with one user message; `over` replaces any field. */
const turn = (content: string, over: Partial<TurnContext> = {}): TurnContext => ({
  userId: U, sid: 's', msgs: [{ role: 'user', content }], pinned: new Set(), focusMode: 'balanced',
  locked: false, settings: {}, collections: [], models: { chat, thinking } as TurnContext['models'],
  abortSignal: new AbortController().signal, ...over,
})

describe('prepareResearch', () => {
  test('an ordinary turn pre-searches the question, without its attachment', async () => {
    const r = await prepareResearch(turn('What is a bee?'))
    expect(searxng.queries).toEqual(['What is a bee?'])
    expect(r.initialResults?.length).toBeGreaterThan(0)
  })

  test('a locked turn neither searches nor fetches a pasted link', async () => {
    const r = await prepareResearch(turn('Summarise https://example.com/page please', { locked: true }))
    expect(searxng.queries).toEqual([])
    expect(r.prefetchedUrls).toEqual([])
    expect(r.initialQueries).toEqual([])
  })

  test('an unlocked turn does try the pasted link', async () => {
    // The fetch itself is refused by the URL guard in tests; that it was attempted is the point.
    const r = await prepareResearch(turn('Summarise http://127.0.0.1:9/page'))
    expect(r.prefetchedUrls.map(p => p.url)).toEqual(['http://127.0.0.1:9/page'])
  })

  test('a message carrying an attachment skips the pre-search and the link prefetch', async () => {
    const r = await prepareResearch(turn('What does it say about https://example.com/x?\n\n---\n[doc.txt]\nThe text.'))
    expect(searxng.queries).toEqual([])
    expect(r.prefetchedUrls).toEqual([])
  })

  test('a monitor with feed items uses them instead of searching', async () => {
    const feedItems = [{ title: 'News', url: 'https://news.example/1', content: 'Today.' }]
    const r = await prepareResearch(turn('What changed?', { monitor: { feedItems } }))
    expect(searxng.queries).toEqual([])
    expect(r.initialResults).toEqual(feedItems)
  })
})

describe('thinkingFor', () => {
  test('only thorough with useThinking researches on the thinking model', () => {
    expect(thinkingFor(turn('q', { focusMode: 'thorough', settings: { useThinking: true } })).researchModel).toBe(thinking)
    expect(thinkingFor(turn('q', { focusMode: 'thorough' })).researchModel).toBe(chat)
    expect(thinkingFor(turn('q', { settings: { useThinking: true } })).researchModel).toBe(chat)
  })
  test('shows thinking per mode as the user set it', () => {
    const settings = { showThinking: { balanced: true, thorough: false } }
    expect(thinkingFor(turn('q', { settings })).showThinking).toBe(true)
    expect(thinkingFor(turn('q', { focusMode: 'thorough', settings })).showThinking).toBe(false)
  })
})

describe('toSearxngCategories', () => {
  test('maps the client chips onto SearXNG names', () => {
    expect(toSearxngCategories(['news', 'discussions', 'tech'])).toBe('news,social media,it')
    expect(toSearxngCategories([])).toBeUndefined()
  })
})
