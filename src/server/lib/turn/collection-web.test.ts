/** Explore's web search: off when not asked for or locked, and screened like the researcher's, so a
 *  query copying the documents' text does not leave. */
import { describe, expect, test, beforeAll, afterAll, afterEach } from 'bun:test'
import { startFakeSearxng } from '../test-support/fake-searxng.ts'
import { envOverride } from '../test-support/env-override.ts'
import { startWeb, webSearchTool, webBlock } from './collection-web.ts'
import type { Gathered } from './collection-evidence.ts'
import type { TurnContext, TurnSink } from './context.ts'

let searxng: ReturnType<typeof startFakeSearxng>
let restoreEnv: () => void
beforeAll(() => {
  searxng = startFakeSearxng(2)
  restoreEnv = envOverride({ SEARXNG_URL: searxng.url, SPEJAREN_URL: '', SEARCH_API_PROVIDER: '' })
})
afterEach(() => { searxng.queries.length = 0 })
afterAll(() => { searxng.stop(); restoreEnv() })

const ctx = (over: Partial<TurnContext> = {}) =>
  ({ msgs: [{ role: 'user', content: 'What does the report conclude?' }], exploreWeb: true, locked: false, ...over }) as TurnContext
const sink = (approve?: boolean) => ({
  step: async () => {},
  requestApproval: approve === undefined ? undefined : async () => approve,
}) as unknown as TurnSink
/** What the agent has read: one part of a document, with terms the user never typed. */
const gathered = { reads: new Map([['C1:1', { text: 'The Halvorsen glacier retreated under the Marsden protocol.' }]]), seen: new Map() } as unknown as Gathered

async function search(query: string, approve?: boolean) {
  const web = await startWeb(ctx())
  if (!web) throw new Error('web search should be on')
  const tool = webSearchTool(ctx(), sink(approve), web, gathered)
  const out = await tool.execute?.({ query }, { toolCallId: 't', messages: [] } as never)
  return { out: String(out), web }
}

describe('startWeb', () => {
  test('off unless asked for, and always off in a locked turn', async () => {
    expect(await startWeb(ctx({ exploreWeb: false }))).toBeUndefined()
    expect(await startWeb(ctx({ locked: true }))).toBeUndefined()
    expect(await startWeb(ctx())).toBeDefined()
  })
})

describe('web_search while exploring', () => {
  test('an ordinary query is sent, and its results numbered for the answer', async () => {
    const { out, web } = await search('ice sheet melting rates')
    expect(searxng.queries).toEqual(['ice sheet melting rates'])
    expect(out).toContain('[1] Result 1')
    expect(webBlock(web)).toContain('[2] Result 2')
  })

  test('a query copying several terms from the documents is refused, even with someone to ask', async () => {
    const { out } = await search('Halvorsen Marsden protocol', true)
    expect(searxng.queries).toEqual([])
    expect(out).toContain('not allowed')
  })

  test('one term from the documents is put to the user: refused with no one to ask, sent when approved', async () => {
    expect((await search('Marsden ice policy')).out).toContain('not allowed')
    expect(searxng.queries).toEqual([])
    await search('Marsden ice policy', true)
    expect(searxng.queries).toEqual(['Marsden ice policy'])
  })

  test('no results, no block', () => {
    expect(webBlock(undefined)).toBe('')
  })
})
