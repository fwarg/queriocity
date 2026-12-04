/** What a turn that produced no answer leaves on the server, and what the retry after one does.
 *
 *  The client's transcript cannot tell a failed attempt that stored nothing from one that stored its
 *  question and then lost the connection, so the server decides from what it has: no answer means
 *  nothing stored, and a question already there is never written twice. Answers here are kept under
 *  50 characters so the answer cache stays out of the way. */

// Must precede the imports below — they reach lib/auth.ts and lib/db.ts, which read env at load.
import '../lib/test-support/test-env.ts'

import { describe, test, expect, beforeAll, beforeEach, afterAll, afterEach } from 'bun:test'
import { Hono } from 'hono'

const { db, users, messages, chatSessions, uploadedFiles } = await import('../lib/db.ts')
const { eq, asc } = await import('drizzle-orm')
const { chatRouter } = await import('./chat.ts')
const { historyRouter } = await import('./history.ts')
const { signToken, AUTH_COOKIE } = await import('../lib/auth.ts')
const { startFakeOpenAI } = await import('../lib/test-support/fake-openai.ts')
const { startFakeSearxng } = await import('../lib/test-support/fake-searxng.ts')
const { envOverride } = await import('../lib/test-support/env-override.ts')
import type { ScriptedStep } from '../lib/test-support/fake-openai.ts'
import type { SseEvent } from '../lib/test-support/fake-searxng.ts'

/** A user per test: turns are rate-limited per user. */
let me = ''
let userCount = 0
const app = new Hono().route('/chat', chatRouter).route('/history', historyRouter)
let cookie = ''
let restoreEnv: () => void
let searxng: ReturnType<typeof startFakeSearxng>
let fake: ReturnType<typeof startFakeOpenAI> | null = null

beforeEach(async () => {
  const now = new Date()
  me = `retry-user-${++userCount}`
  await db.insert(users).values({ id: me, email: `${me}@example.com`, name: null, role: 'user', settings: '{}', tokenVersion: 0, createdAt: now, updatedAt: now })
  cookie = `${AUTH_COOKIE}=${await signToken({ userId: me, email: `${me}@example.com`, role: 'user', tokenVersion: 0 })}`
})

beforeAll(() => {
  searxng = startFakeSearxng()
  restoreEnv = envOverride({ CHAT_API_KEY: 'test', CHAT_MODEL: 'fake', SEARXNG_URL: searxng.url, SPEJAREN_URL: '', SEARCH_API_PROVIDER: '', RERANK_MODEL: '' })
})

afterEach(() => { fake?.stop(); fake = null })
afterAll(() => { searxng.stop(); restoreEnv() })

/** Points the chat model at a fresh fake serving `script`. */
function useModel(script: ScriptedStep[]) {
  fake = startFakeOpenAI(script)
  process.env.CHAT_BASE_URL = fake.baseURL
  return fake
}

const user = (content: string) => ({ role: 'user' as const, content })
const assistant = (content: string) => ({ role: 'assistant' as const, content })

async function post(sessionId: string, msgs: Array<{ role: 'user' | 'assistant'; content: string }>, opts: { focusMode?: string; regenerate?: boolean; questionId?: string; attachedFileIds?: string[] } = {}): Promise<SseEvent[]> {
  const res = await app.request('/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      sessionId, focusMode: opts.focusMode ?? 'flash', messages: msgs,
      ...(opts.regenerate ? { regenerate: true } : {}),
      ...(opts.questionId ? { questionId: opts.questionId } : {}),
      ...(opts.attachedFileIds?.length ? { attachedFileIds: opts.attachedFileIds } : {}),
    }),
  })
  return (await res.text()).split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)))
}

/** What the session holds, in the order the client would read it. */
async function transcript(sessionId: string) {
  const rows = await db.select({ role: messages.role, content: messages.content }).from(messages)
    .where(eq(messages.sessionId, sessionId)).orderBy(asc(messages.createdAt))
  return { questions: rows.filter(r => r.role === 'user').map(r => r.content), answers: rows.filter(r => r.role === 'assistant').map(r => r.content) }
}

/** The events of a turn that produced nothing: the client needs a reason and a Retry, the transcript
 *  must stay as it was, and the failure must not arrive as answer text. */
function expectFailedTurn(events: SseEvent[]) {
  expect(events.filter(e => e.type === 'text')).toEqual([])
  expect(events.find(e => e.type === 'answer_failed')).toMatchObject({ statusKey: 'answer.emptyResponse' })
  const done = events.find(e => e.type === 'done')
  expect(done).toBeDefined()
  expect(done).not.toHaveProperty('assistantMessageId')
}

describe('a turn with no answer', () => {
  test('flash says so once, and stores neither question nor chat', async () => {
    useModel([{ text: [''] }])
    const events = await post('empty-flash', [user('Say nothing')])
    expectFailedTurn(events)
    expect(await transcript('empty-flash')).toEqual({ questions: [], answers: [] })
    expect(await db.select({ id: chatSessions.id }).from(chatSessions).where(eq(chatSessions.id, 'empty-flash'))).toEqual([])
  })

  test('balanced does not write the failure into the answer body, where it would be stored as one', async () => {
    // Both the researcher's pass and the synthesis fallback come back empty.
    useModel([{ text: [''] }, { text: [''] }])
    const events = await post('empty-balanced', [user('Say nothing at all')], { focusMode: 'balanced' })
    expectFailedTurn(events)
    expect(await transcript('empty-balanced')).toEqual({ questions: [], answers: [] })
  })

  test('leaves an earlier exchange in the chat exactly as it was', async () => {
    useModel([{ text: ['The first answer.'] }])
    await post('empty-second', [user('First question')])
    useModel([{ text: [''] }])
    await post('empty-second', [user('First question'), user('Second question')])
    expect(await transcript('empty-second')).toEqual({ questions: ['First question'], answers: ['The first answer.'] })
  })
})

describe('retrying after a turn with no answer', () => {
  test('one question is stored, not two', async () => {
    useModel([{ text: [''] }])
    await post('retry-plain', [user('What is a bee?')])
    // As the client sends it: an ordinary turn, since the question never reached the database.
    useModel([{ text: ['Bees make honey.'] }])
    await post('retry-plain', [user('What is a bee?')])
    expect(await transcript('retry-plain')).toEqual({ questions: ['What is a bee?'], answers: ['Bees make honey.'] })
  })

  test('a failed replacement keeps the answer it was to replace until one comes', async () => {
    useModel([{ text: ['The first answer.'] }])
    await post('retry-regen', [user('What is a bee?')])
    // The replacement produces nothing: it stores nothing and deletes nothing, so the chat is not left
    // with its question and no answer at all.
    useModel([{ text: [''] }])
    await post('retry-regen', [user('What is a bee?')], { regenerate: true })
    expect(await transcript('retry-regen')).toEqual({ questions: ['What is a bee?'], answers: ['The first answer.'] })
    // The retry of that failed replacement is still a replacement: the question is already stored, so
    // sending it as an ordinary turn would leave a second copy behind.
    useModel([{ text: ['A better answer.'] }])
    await post('retry-regen', [user('What is a bee?')], { regenerate: true })
    expect(await transcript('retry-regen')).toEqual({ questions: ['What is a bee?'], answers: ['A better answer.'] })
  })

  test('a chat with earlier answers keeps them, and ends with one copy of the question', async () => {
    useModel([{ text: ['Answers wasps.'] }])
    await post('retry-later', [user('What do wasps make?')])
    useModel([{ text: [''] }])
    await post('retry-later', [user('What do wasps make?'), user('And bees?')])
    useModel([{ text: ['Bees make honey.'] }])
    await post('retry-later', [user('What do wasps make?'), user('And bees?')])
    expect(await transcript('retry-later')).toEqual({
      questions: ['What do wasps make?', 'And bees?'],
      answers: ['Answers wasps.', 'Bees make honey.'],
    })
  })

  test('a turn stored while the client was away is replaced by its retry', async () => {
    useModel([{ text: ['Answered while away.'] }])
    await post('retry-away', [user('What is a bee?')], { questionId: 'q-away' })
    useModel([{ text: ['Answered again.'] }])
    await post('retry-away', [user('What is a bee?')], { questionId: 'q-away' })
    expect(await transcript('retry-away')).toEqual({ questions: ['What is a bee?'], answers: ['Answered again.'] })
  })

  test('the same text asked again on purpose is a turn of its own', async () => {
    useModel([{ text: ['One.'] }])
    await post('retry-repeat', [user('continue')], { questionId: 'q-one' })
    useModel([{ text: ['Two.'] }])
    await post('retry-repeat', [user('continue'), assistant('One.'), user('continue')], { questionId: 'q-two' })
    expect(await transcript('retry-repeat')).toEqual({ questions: ['continue', 'continue'], answers: ['One.', 'Two.'] })
  })

  test('retrying a question that was never stored leaves the previous answer alone', async () => {
    useModel([{ text: ['A1.'] }])
    await post('retry-unstored', [user('q1')], { questionId: 'q-first' })
    useModel([{ text: ['A2.'] }])
    await post('retry-unstored', [user('q1'), assistant('A1.'), user('q2')], { questionId: 'q-lost', regenerate: true })
    expect(await transcript('retry-unstored')).toEqual({ questions: ['q1', 'q2'], answers: ['A1.', 'A2.'] })
  })

  test('so does a client that sends no question id', async () => {
    useModel([{ text: ['A1.'] }])
    await post('retry-old-client', [user('q1')])
    useModel([{ text: ['A2.'] }])
    await post('retry-old-client', [user('q1'), assistant('A1.'), user('q2')], { regenerate: true })
    expect(await transcript('retry-old-client')).toEqual({ questions: ['q1', 'q2'], answers: ['A1.', 'A2.'] })
  })

  test('an id taken in another chat neither fails the turn nor touches that chat', async () => {
    useModel([{ text: ['Theirs.'] }])
    await post('retry-taken-a', [user('q')], { questionId: 'q-taken' })
    useModel([{ text: ['Mine.'] }])
    await post('retry-taken-b', [user('q')], { questionId: 'q-taken' })
    expect(await transcript('retry-taken-a')).toEqual({ questions: ['q'], answers: ['Theirs.'] })
    expect(await transcript('retry-taken-b')).toEqual({ questions: ['q'], answers: ['Mine.'] })
  })
})

describe('a chat deleted while it is being answered', () => {
  /** Starts a turn, deletes its chat once the answer is under way, and waits for the turn to end. */
  async function deleteMidAnswer(sessionId: string, remove: () => Promise<unknown>) {
    let release = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const model = Bun.serve({ port: 0, fetch: async () => {
      const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'fake', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      return new Response(new ReadableStream({ async start(ctl) {
        const enc = new TextEncoder()
        ctl.enqueue(enc.encode(chunk({ role: 'assistant', content: 'Half an answer, long enough to be past any buffering. '.repeat(8) })))
        await gate
        try { ctl.enqueue(enc.encode(chunk({}, 'stop') + 'data: [DONE]\n\n')); ctl.close() } catch { /* the turn was aborted */ }
      } }), { headers: { 'Content-Type': 'text/event-stream' } })
    } })
    process.env.CHAT_BASE_URL = `http://localhost:${model.port}/v1`
    const turn = post(sessionId, [user('Long question')], { questionId: `q-${sessionId}` })
    const { getRun } = await import('../lib/stream-buffer.ts')
    while (!getRun(sessionId)?.events.some(e => e.includes('"text"') && e.includes('Half'))) await Bun.sleep(5)
    await remove()
    release()
    await turn
    await model.stop(true)
  }
  const del = (id: string) => app.request(`/history/${id}`, { method: 'DELETE', headers: { Cookie: cookie } })
  const rowOf = (id: string) => db.select({ id: chatSessions.id }).from(chatSessions).where(eq(chatSessions.id, id)).get()

  test('a stored chat does not come back', async () => {
    useModel([{ text: ['First.'] }])
    await post('del-stored', [user('q1')])
    await deleteMidAnswer('del-stored', async () => expect((await del('del-stored')).status).toBe(200))
    expect(await rowOf('del-stored')).toBeUndefined()
  })

  test('a new chat with no row yet is not created', async () => {
    await deleteMidAnswer('del-new', async () => expect((await del('del-new')).status).toBe(200))
    expect(await rowOf('del-new')).toBeUndefined()
  })

  test('not even when Stop came first', async () => {
    await deleteMidAnswer('del-stopped', async () => {
      await app.request('/chat/del-stopped/stop', { method: 'POST', headers: { Cookie: cookie } })
      await del('del-stopped')
    })
    expect(await rowOf('del-stopped')).toBeUndefined()
  })

  test('nor when it went by some other way, such as with its space', async () => {
    useModel([{ text: ['First.'] }])
    await post('del-bulk', [user('q1')])
    await deleteMidAnswer('del-bulk', async () => { await db.delete(chatSessions).where(eq(chatSessions.id, 'del-bulk')) })
    expect(await rowOf('del-bulk')).toBeUndefined()
  })
})

describe('a failed turn in a chat that already exists', () => {
  test('keeps the lock its confidential attachment earned', async () => {
    const now = new Date()
    await db.insert(uploadedFiles).values({ id: 'retry-secret', userId: me, filename: 'Salary list', mimeType: 'text/plain', size: 12, confidential: true, createdAt: now, updatedAt: now })
    useModel([{ text: ['An ordinary answer.'] }])
    await post('retry-lock', [user('First question')])
    // Unrestricted until now: the lock is what the failed turn has to leave behind.
    const before = await db.select({ locked: chatSessions.locked }).from(chatSessions).where(eq(chatSessions.id, 'retry-lock')).get()
    expect(before?.locked).toBe(false)
    // A turn reading a confidential resource, which then produced nothing. The question stays with the
    // client and is sent again, so the chat cannot be left unrestricted with that text in it.
    useModel([{ text: [''] }])
    const events = await post('retry-lock', [user('Summarise the attached')], { attachedFileIds: ['retry-secret'] })
    expect(events.find(e => e.type === 'done')).toMatchObject({ chatLocked: true, lockedBy: ['Salary list'] })
    const row = await db.select({ locked: chatSessions.locked, lockedBy: chatSessions.lockedBy }).from(chatSessions)
      .where(eq(chatSessions.id, 'retry-lock')).get()
    expect(row?.locked).toBe(true)
    expect(JSON.parse(row?.lockedBy ?? '[]')).toContain('Salary list')
  })
})

describe('a message refused before the turn', () => {
  test('a locked chat refuses an image with a code the client can translate', async () => {
    const now = new Date()
    await db.insert(chatSessions).values({ id: 'retry-locked', title: 'Locked', userId: me, spaceId: null, locked: true, createdAt: now, updatedAt: now })
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ sessionId: 'retry-locked', focusMode: 'image', messages: [user('Draw a bee')] }),
    })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'image_locked' })
  })
})
