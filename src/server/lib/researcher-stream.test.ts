/** How a researcher stream is routed: answer text to onText, web results to onSources, progress
 *  steps to the client, and thinking only when the user asked to see it. */
import { describe, expect, test } from 'bun:test'
import { drainResearcherStream, type ResearcherStreamPart, type SSEStream } from './researcher-stream.ts'
import { ThinkExtractor } from './think-extractor.ts'
import type { ChatEvent } from '../../shared/chat-events.ts'
import type { SearchResult } from './search/index.ts'

const result: SearchResult = { title: 'Bees', url: 'https://bees.example/a', content: 'About bees.' }

/** The parts a run with one web search and a short answer produces. */
const parts = [
  { type: 'start-step' },
  { type: 'tool-call', toolName: 'web_search', toolCallId: '1', input: { queries: ['bees'] } },
  { type: 'tool-result', toolName: 'web_search', toolCallId: '1', input: {}, output: { results: [result], searchesLeft: 2 } },
  { type: 'tool-call', toolName: 'fetch_url', toolCallId: '2', input: { url: 'https://bees.example/a' } },
  { type: 'reasoning-delta', id: 'r', text: 'Hmm.' },
  { type: 'text-delta', id: 't', text: '<think>plan</think>Bees ' },
  { type: 'text-delta', id: 't', text: 'pollinate.' },
  { type: 'finish', finishReason: 'stop', totalUsage: {} },
] as unknown as ResearcherStreamPart[]

async function drain(opts: { showThinking: boolean; extractor?: boolean; emitTextAsThinking?: boolean }) {
  const events: ChatEvent[] = []
  const stream: SSEStream = { writeSSE: async ({ data }) => { events.push(JSON.parse(data)) }, ping: async () => {} }
  const text: string[] = [], sources: SearchResult[][] = [], searches: unknown[] = []
  const finish = await drainResearcherStream({ stream: (async function* () { yield* parts })() }, {
    stream, showThinking: opts.showThinking, extractor: opts.extractor ? new ThinkExtractor() : null,
    emitSearchStatus: args => { searches.push(args) }, onText: t => { text.push(t) }, onSources: r => { sources.push(r) },
    emitTextAsThinking: opts.emitTextAsThinking, maxSteps: 4,
  })
  const thinking = events.flatMap(e => e.type === 'thinking' ? [e.delta] : []).join('')
  const steps = events.flatMap(e => e.type === 'status' && e.step ? [e.step.kind] : [])
  return { finish, text: text.join(''), sources, searches, thinking, steps }
}

describe('drainResearcherStream', () => {
  test('routes the answer, sources and progress, and returns the finish reason', async () => {
    const r = await drain({ showThinking: false, extractor: true })
    expect(r.finish).toBe('stop')
    expect(r.text).toBe('Bees pollinate.')
    expect(r.sources).toEqual([[result]])
    expect(r.searches).toEqual([{ queries: ['bees'] }])
    expect(r.steps).toEqual(['reason', 'results', 'read'])
  })

  test('hidden thinking is not sent, but the <think> block still stays out of the answer', async () => {
    const r = await drain({ showThinking: false, extractor: true })
    expect(r.thinking).toBe('')
    expect(r.text).not.toContain('plan')
  })

  test('shown thinking carries reasoning, the <think> block, searches and the page read', async () => {
    const r = await drain({ showThinking: true, extractor: true })
    for (const part of ['Hmm.', 'plan', '"bees"', 'bees.example']) expect(r.thinking).toContain(part)
    expect(r.thinking).not.toContain('pollinate')
  })

  test('the thorough researcher mirrors its notes into thinking', async () => {
    const r = await drain({ showThinking: true, extractor: true, emitTextAsThinking: true })
    expect(r.thinking).toContain('Bees pollinate.')
    expect(r.text).toBe('Bees pollinate.')
  })

  test('a non-array search result (search exhausted) yields no sources', async () => {
    const exhausted = parts.map(p => p.type === 'tool-result' ? { ...p, output: 'Search unavailable.' } : p) as ResearcherStreamPart[]
    const sources: SearchResult[][] = []
    await drainResearcherStream({ stream: (async function* () { yield* exhausted })() }, {
      stream: { writeSSE: async () => {}, ping: async () => {} }, showThinking: true, extractor: null,
      emitSearchStatus: () => {}, onText: () => {}, onSources: r => { sources.push(r) },
    })
    expect(sources).toEqual([[]])
  })
})
