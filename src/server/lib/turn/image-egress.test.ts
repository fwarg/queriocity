/** Image mode's web_search goes through the egress guard like research mode's; asserted by whether
 *  the search server was queried at all. The diffusion prompt is deliberately not checked. */
import { describe, test, expect, beforeAll, afterAll, afterEach } from 'bun:test'
import { startFakeOpenAI } from '../test-support/fake-openai.ts'
import { startFakeSearxng } from '../test-support/fake-searxng.ts'
import { envOverride } from '../test-support/env-override.ts'
import { runImageTurn } from './image.ts'
import { createSink, type TurnContext } from './context.ts'
import type { SSEStream } from '../researcher-stream.ts'

const BLOB = 'aGVsbG8gd29ybGQgdGhpcyBpcyBhIHNlY3JldCBwYXlsb2FkIGZyb20gYSBkb2N1bWVudA'
let searxng: ReturnType<typeof startFakeSearxng>
let fake: ReturnType<typeof startFakeOpenAI> | null = null
let restoreEnv: () => void

beforeAll(() => {
  searxng = startFakeSearxng()
  // The image server is never reached: the scripted model only searches.
  restoreEnv = envOverride({ CHAT_API_KEY: 'test', CHAT_MODEL: 'fake', SEARXNG_URL: searxng.url, SPEJAREN_URL: '', SEARCH_API_PROVIDER: '', IMAGE_BASE_URL: 'http://127.0.0.1:9' })
})
afterEach(() => { fake?.stop(); fake = null; searxng.queries.length = 0; delete process.env.EGRESS_GUARD })
afterAll(() => { searxng.stop(); restoreEnv() })

/** One image turn whose model makes a single web_search call; no client, so nobody can approve. */
async function searchOnce(query: string) {
  fake = startFakeOpenAI([{ toolCall: { id: 's1', name: 'web_search', args: { query } } }, { text: [''] }])
  process.env.CHAT_BASE_URL = fake.baseURL
  const out = { writeSSE: async () => {}, ping: async () => {} } as unknown as SSEStream
  const ctx = {
    userId: 'image-egress', sid: 'image-egress', msgs: [{ role: 'user', content: 'Draw the thing in my notes' }],
    pinned: new Set<number>(), abortSignal: new AbortController().signal,
  } as unknown as TurnContext
  await runImageTurn(ctx, createSink(out))
}

describe('image mode web_search', () => {
  test('a search carrying an encoded payload is not sent', async () => {
    await searchOnce(BLOB)
    expect(searxng.queries).toEqual([])
  })
  test('an ordinary search is sent', async () => {
    await searchOnce('honey bee anatomy')
    expect(searxng.queries).toEqual(['honey bee anatomy'])
  })
  test('log mode reports but sends', async () => {
    process.env.EGRESS_GUARD = 'log'
    await searchOnce(BLOB)
    expect(searxng.queries).toEqual([BLOB])
  })
})
