/** ChatRun folds a chat stream's events into the answer, its progress log and its footer — the
 *  logic that used to live inline in useChat's run(). Driven here with plain recorders for state. */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { translate } from '@shared/i18n/index.ts'
import type { TFunction } from '../lib/i18n.tsx'
import type { LogStep } from '../components/ProgressLog.tsx'
import type { DoneEvent } from '@shared/chat-events.ts'
import type { StepKind } from '@shared/progress-step.ts'
import { ChatRun, guardedView, answerFooter, type ChatChunk, type EgressApproval, type FocusMode } from './chat-run.ts'

// No browser here: run animation frames immediately, and put the globals back for other files.
const original = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame }
beforeAll(() => {
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0 }) as typeof requestAnimationFrame
  globalThis.cancelAnimationFrame = () => {}
})
afterAll(() => {
  globalThis.requestAnimationFrame = original.raf
  globalThis.cancelAnimationFrame = original.caf
})

const t: TFunction = (key, vars) => translate('en', key, vars)

function harness(focusMode: FocusMode = 'balanced', question = 'What is a bee?', current = { value: true }) {
  const seen = { streaming: '', thinking: '', status: '', answerTime: '', steps: [] as LogStep[], approval: null as EgressApproval | null, sessions: [] as Array<[string, string]> }
  const liveSessionRef = { current: undefined as string | undefined }
  const rafRef = { current: 0 }
  const run = new ChatRun(guardedView({
    t,
    setStreaming: s => { seen.streaming = s },
    setStreamingThinking: s => { seen.thinking = s },
    setStatus: s => { seen.status = s },
    setSteps: s => { seen.steps = s },
    setAnswerTime: s => { seen.answerTime = s },
    setApproval: a => { seen.approval = typeof a === 'function' ? a(seen.approval) : a },
    setContext: () => {},
    setSession: id => { liveSessionRef.current = id },
    rafRef,
    onSessionCreated: (id, title) => { seen.sessions.push([id, title]) },
  }, () => current.value), question, focusMode)
  const feed = (...chunks: ChatChunk[]) => chunks.forEach(c => run.handle(c))
  return { run, seen, liveSessionRef, rafRef, feed, current }
}

const step = (kind: StepKind): ChatChunk => ({ type: 'status', text: kind, step: { kind } })
const done = (extra: Partial<DoneEvent> = {}): ChatChunk => ({ type: 'done', sessionId: 's1', elapsedMs: 2500, userMessageId: 'u1', assistantMessageId: 'a1', ...extra })

describe('ChatRun', () => {
  test('streams text, ends the open step when the answer starts, and clears the status line', () => {
    const { run, seen, feed } = harness()
    feed({ type: 'session', sessionId: 's1' }, step('search'), { type: 'status', text: 'Retrying…' }, { type: 'text', delta: 'Bees ' }, { type: 'text', delta: 'buzz.' })
    expect(seen.streaming).toBe('Bees buzz.')
    expect(seen.status).toBe('')
    expect(seen.steps).toHaveLength(1)
    expect(seen.steps[0].endedAt).toBeDefined()
    expect(run.text).toBe('Bees buzz.')
  })

  test('builds the stored answer with its sources, thinking and the model that wrote it', () => {
    const { run, liveSessionRef, seen, feed } = harness()
    feed(
      { type: 'session', sessionId: 's1' },
      { type: 'model', id: 'm', label: 'Big', kind: 'cloud', provider: 'Cloudy' },
      { type: 'sources', sources: [{ title: 'A', url: 'https://a.example' }] },
      { type: 'thinking', delta: 'hm' },
      { type: 'text', delta: 'Answer [1].' },
      done({ title: 'Bees' }),
    )
    expect(run.answer()).toMatchObject({
      id: 'a1', role: 'assistant', content: 'Answer [1].', thinking: 'hm',
      sources: [{ title: 'A', url: 'https://a.example' }], model: { id: 'm', kind: 'cloud', provider: 'Cloudy' },
    })
    expect(run.storedIds).toEqual({ user: 'u1', assistant: 'a1' })
    expect(liveSessionRef.current).toBe('s1')
    expect(seen.sessions).toEqual([['s1', 'Bees']])
    // Just the model in the footer; where it went is on the badge, the rest in its tooltip.
    expect(seen.answerTime).toContain('Model: Big.')
    expect(seen.answerTime).not.toContain('Cloudy')
  })

  test('names the session after the question when the server sends no title', () => {
    const { seen, feed } = harness('flash', 'q'.repeat(80))
    feed({ type: 'text', delta: 'x' }, done())
    expect(seen.sessions[0][1]).toBe('q'.repeat(60))
  })

  test('counts an image as an answer, and nothing as none', () => {
    const image = harness('image')
    image.feed({ type: 'image', url: '/images/u/1.png', alt: 'a bee' })
    expect(image.run.produced).toBe(true)
    expect(image.run.answer()?.images).toEqual([{ url: '/images/u/1.png', alt: 'a bee' }])
    expect(harness().run.answer()).toBeNull()
  })

  test('raises, re-times and closes an egress prompt', () => {
    const { seen, feed } = harness()
    feed({ type: 'approval', id: 'p1', kind: 'fetch', target: 'https://x.example', reasons: ['r'], timeoutMs: 1000 })
    expect(seen.approval).toMatchObject({ id: 'p1', kind: 'fetch', target: 'https://x.example' })
    feed({ type: 'approval_closed', id: 'other', allowed: false })
    expect(seen.approval?.id).toBe('p1')
    feed({ type: 'approval_closed', id: 'p1', allowed: false })
    expect(seen.approval).toBeNull()
  })

  test('names the default model too, marked as the default', () => {
    const { run, seen, feed } = harness()
    feed({ type: 'text', delta: 'x' }, done({ model: { id: 'gemma4-26b', label: 'Gemma4-26B', kind: 'default' } }))
    expect(run.answer()?.model).toEqual({ id: 'gemma4-26b', label: 'Gemma4-26B', kind: 'default' })
    expect(seen.answerTime).toContain('Model: default (Gemma4-26B).')
  })

  test('takes the hosting provider and cost from the end of the run', () => {
    const { run, seen, feed } = harness()
    feed(
      { type: 'model', id: 'm', label: 'Big', kind: 'cloud', provider: 'Cortecs' },
      { type: 'text', delta: 'x' },
      done({ model: { id: 'm', label: 'Big', kind: 'cloud', provider: 'Cortecs', via: 'entrim', cost: 0.00002, currency: 'EUR' } }),
    )
    expect(run.answer()?.model).toMatchObject({ via: 'entrim', cost: 0.00002 })
    expect(seen.answerTime).toContain('Model: Big.')
    expect(seen.answerTime).not.toContain('Cost')
  })

  test('puts a cloud model\'s error in the footer, after the model note', () => {
    const { seen, feed } = harness()
    feed(
      { type: 'model', id: 'm', label: 'Big', kind: 'cloud', provider: 'Cortecs' },
      { type: 'model_error', provider: 'Cortecs', message: 'Model missing does not exist' },
      done(),
    )
    expect(seen.answerTime).toContain('Cortecs returned an error: Model missing does not exist')
    expect(seen.answerTime.indexOf('sent to Cortecs')).toBeLessThan(seen.answerTime.indexOf('returned an error'))
  })

  test('updates a document-reading step in place, and names the documents read in the footer', () => {
    const { seen, feed } = harness()
    const docs = (index: number): ChatChunk => ({ type: 'status', text: '', step: { kind: 'documents', index, total: 3, update: index > 0 } })
    feed(docs(0), docs(1), docs(2), { type: 'coverage', documents: 3, mode: 'extract', trimmed: true, irrelevant: 1 }, { type: 'text', delta: 'x' }, done())
    expect(seen.steps).toHaveLength(1)
    expect(seen.steps[0]).toMatchObject({ kind: 'documents', index: 2 })
    expect(seen.answerTime).toContain('3 documents read for this question, 1 with nothing on it, shortened to fit the model')
    expect(seen.answerTime).not.toContain(translate('en', 'answer.noSearchResults'))
  })

  test('says how Auto read the collection, and how an exploration went', () => {
    const { seen, feed } = harness()
    feed(
      { type: 'collection_mode', mode: 'explore', reason: 'a targeted question' },
      { type: 'exploration', steps: 12, notes: 5, endedEarly: true },
      { type: 'text', delta: 'x' }, done(),
    )
    expect(seen.answerTime).toContain('12 model calls exploring the collection, 5 notes, ended before the model was done')
    expect(seen.answerTime).toContain('Auto read the collection as Explore: a targeted question.')
  })

  test('puts a refused model pick in the footer', () => {
    const { seen, feed } = harness()
    feed({ type: 'model_notice', reason: 'budget', message: 'Over budget.' }, { type: 'text', delta: 'x' }, done())
    expect(seen.answerTime).toContain(translate('en', 'modelNotice.budget'))
  })

  test('shows a named status in the reader\'s language, and prose from an older server as it came', () => {
    const { seen, feed } = harness()
    feed({ type: 'status', text: 'Thinking…', statusKey: 'status.thinking' })
    expect(seen.status).toBe(translate('en', 'status.thinking'))
    feed({ type: 'status', text: 'Something the server has always said' })
    expect(seen.status).toBe('Something the server has always said')
  })

  test('keeps why a turn ended with nothing, in the reader\'s language', () => {
    const { run, seen, feed } = harness()
    feed({ type: 'answer_failed', text: 'Model returned empty response.', statusKey: 'answer.emptyResponse' })
    expect(run.produced).toBe(false)
    expect(run.failureNote).toBe(translate('en', 'answer.emptyResponse'))
    // Transient status is not an explanation of an empty turn; the log line stays where it is.
    expect(seen.status).toBe('')
  })

  test('writes nothing once the run is no longer the one on screen', () => {
    const current = { value: true }
    const { run, seen, liveSessionRef, feed } = harness('balanced', 'What is a bee?', current)
    feed({ type: 'session', sessionId: 's1' }, { type: 'text', delta: 'Half ' })
    current.value = false // the user opened another chat; this run is still closing
    feed({ type: 'text', delta: 'an answer' }, { type: 'status', text: 'Working' }, { type: 'sources', sources: [{ title: 'A', url: 'https://a.example' }] }, done({ title: 'Bees' }))
    expect(seen.streaming).toBe('Half ')
    expect(seen.status).toBe('')
    expect(seen.answerTime).toBe('')
    expect(seen.sessions).toEqual([])
    expect(liveSessionRef.current).toBe('s1')
    // Its own record is still complete: the run is dropped from the screen, not from the chat,
    // which the server has stored all the same.
    expect(run.text).toBe('Half an answer')
  })

  test('a stale run leaves the animation frame the run on screen queued alone', () => {
    const current = { value: true }
    const { run, seen, rafRef, feed } = harness('balanced', 'What is a bee?', current)
    feed({ type: 'session', sessionId: 's1' }, { type: 'text', delta: 'Half ' })
    current.value = false
    // The frame the new run has queued, as a number of its own.
    rafRef.current = 7
    feed({ type: 'text', delta: 'an answer' })
    // Cancelling it from here left the answer being typed into the new chat unpainted until its next
    // chunk arrived.
    expect(rafRef.current).toBe(7)
    // Still the last frame the live run painted.
    expect(seen.streaming).toBe('Half ')
    expect(run.text).toBe('Half an answer')
  })

  test('keeps what a left-behind screen refused, so reopening the chat can show it', () => {
    const current = { value: true }
    const { run, seen, feed } = harness('balanced', 'What is a bee?', current)
    feed({ type: 'status', text: 'Reading the collection', statusKey: 'status.choosingMode' })
    current.value = false // the user left: nothing more of this run reaches that screen
    feed(
      { type: 'status', text: 'Searching', step: { kind: 'search' } },
      { type: 'approval', id: 'p1', kind: 'fetch', target: 'https://x.example', reasons: ['r'], timeoutMs: 60000 },
      { type: 'context', budgetChars: 100, systemChars: 0, pinnedChars: 0, historyChars: 0, summaryChars: 0, searchChars: 0, cut: 0, lostBefore: 0, pinnedTruncated: false },
    )
    expect(seen.status).toBe(translate('en', 'status.choosingMode'))
    expect(seen.approval).toBeNull()
    // The prompt cannot be answered in a chat that is off screen, and is never answered for the user;
    // it is kept so that coming back in time asks the question again.
    expect(run.approval).toMatchObject({ id: 'p1', target: 'https://x.example' })
    expect(run.lastStatus).toBe(translate('en', 'status.choosingMode'))
    expect(run.logSteps.map(s => s.kind)).toEqual(['search'])
    expect(run.context).toMatchObject({ budgetChars: 100 })
    feed({ type: 'approval_closed', id: 'p1', allowed: false })
    expect(run.approval).toBeNull()
  })

  test('names the provider\'s own error beside the empty answer', () => {
    const { run, feed } = harness()
    feed({ type: 'answer_failed', text: 'no text', statusKey: 'answer.emptyResponse' }, { type: 'model_error', provider: 'Cortecs', message: 'out of credit' })
    expect(run.failureReason).toContain(translate('en', 'answer.emptyResponse'))
    expect(run.failureReason).toContain('out of credit')
  })

  test('does not list a chat whose turn stored nothing', () => {
    const { run, seen, feed } = harness()
    // An answer that never came stores no question and no chat row (finishTurn in routes/chat.ts), so
    // a sidebar entry would point at a chat that is not there.
    feed({ type: 'answer_failed', text: 'no text', statusKey: 'answer.emptyResponse' }, { type: 'done', sessionId: 's1', elapsedMs: 10 })
    expect(run.session).toMatchObject({ sessionId: 's1', stored: false })
    expect(seen.sessions).toEqual([])
  })
})

describe('answerFooter', () => {
  const base = { elapsedMs: 1234, images: 0, sources: 0, blockedEngines: [] as string[], modelNote: '' }

  test('says an always-searching mode found nothing, but not flash', () => {
    expect(answerFooter(t, { ...base, focusMode: 'balanced' })).toContain(translate('en', 'answer.noSearchResults'))
    expect(answerFooter(t, { ...base, focusMode: 'flash' })).not.toContain(translate('en', 'answer.noSearchResults'))
  })

  test('blames blocked engines for an empty search', () => {
    expect(answerFooter(t, { ...base, focusMode: 'balanced', blockedEngines: ['google'] })).toContain('google')
  })

  test('counts sources and appends the model note', () => {
    const footer = answerFooter(t, { ...base, focusMode: 'thorough', sources: 3, modelNote: 'Model: Big.' })
    expect(footer).toContain('3 search results')
    expect(footer.endsWith('. Model: Big.')).toBe(true)
  })
})
