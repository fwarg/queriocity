/** useChat with a chat left while it is still answering: its run goes on, but writes nothing on screen. */
import { describe, expect, test } from 'bun:test'
import { act, eventStream, renderHook, waitFor, withDom } from '../test-support/render.ts'
import type { ChatEvent } from '@shared/chat-events.ts'
import { useChat, type ReportedChat } from './useChat.ts'

const api = withDom()

type Turn = ReturnType<typeof eventStream<ChatEvent>> & { sessionId: string; question: string }

/** Renders the hook; every question sent opens a stream in `turns` for the test to answer. */
function chat() {
  const turns: Turn[] = []
  const created: ReportedChat[] = []
  const background: ReportedChat[] = []
  api.routes['POST /api/chat'] = body => {
    const { sessionId, messages } = body as { sessionId: string; messages: Array<{ content: string }> }
    const stream = eventStream<ChatEvent>()
    turns.push({ ...stream, sessionId, question: messages[messages.length - 1].content })
    stream.send({ type: 'session', sessionId })
    return stream.response
  }
  const { result } = renderHook(() => useChat({
    sessionId: undefined, focusMode: 'balanced', followUpSuggestions: false,
    onSessionCreated: c => created.push(c), onBackgroundSession: c => background.push(c),
  }))
  const ask = async (text: string) => {
    act(() => { void result.current.submit(text) })
    await waitFor(() => expect(turns.at(-1)?.question).toBe(text))
    return turns[turns.length - 1]
  }
  return { result, turns, created, background, ask }
}

const answer = async (turn: Turn, text: string) => act(async () => {
  turn.send({ type: 'text', delta: text })
  turn.send({ type: 'done', sessionId: turn.sessionId, elapsedMs: 10, title: `About ${turn.question}`, userMessageId: `${text}-q`, assistantMessageId: `${text}-a` })
  turn.end()
  await Bun.sleep(5)
})
const contents = (messages: Array<{ content: string }>) => messages.map(m => m.content)

describe('useChat', () => {
  test('streams an answer and keeps it with the ids it was stored under', async () => {
    const { result, created, ask } = chat()
    const turn = await ask('Bees?')
    expect(result.current.busy).toBe(true)
    act(() => turn.send({ type: 'text', delta: 'They make' }))
    await waitFor(() => expect(result.current.streaming).toBe('They make'))
    await answer(turn, ' honey')
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(contents(result.current.messages)).toEqual(['Bees?', 'They make honey'])
    expect(result.current.messages.map(m => m.id)).toEqual([' honey-q', ' honey-a'])
    expect(result.current.streaming).toBe('')
    expect(created).toMatchObject([{ sessionId: turn.sessionId, title: 'About Bees?' }])
  })

  test('an answer to a chat the user left does not reach the new one', async () => {
    const { result, created, background, ask } = chat()
    const left = await ask('Old?')
    act(() => result.current.reset())
    expect(result.current).toMatchObject({ messages: [], busy: false, streaming: '' })
    expect(background).toMatchObject([{ sessionId: left.sessionId, provisional: true }])

    const current = await ask('New?')
    expect(current.sessionId).not.toBe(left.sessionId)
    await answer(left, 'Old answer')
    expect(contents(result.current.messages)).toEqual(['New?'])
    expect(result.current.busy).toBe(true)
    expect(created).toEqual([])
    expect(background.at(-1)).toMatchObject({ sessionId: left.sessionId, title: 'About Old?' })

    await answer(current, 'New answer')
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(contents(result.current.messages)).toEqual(['New?', 'New answer'])
    expect(api.calls.some(c => c.endsWith('/stop'))).toBe(false)
  })

  test('returning to a chat still answering shows what it has written so far', async () => {
    const { result, ask } = chat()
    const turn = await ask('Slow?')
    act(() => result.current.reset())
    await act(async () => { turn.send({ type: 'text', delta: 'Half an' }); await Bun.sleep(5) })
    expect(result.current.streaming).toBe('')

    act(() => { expect(result.current.openChat(turn.sessionId)).toBe(true) })
    expect(contents(result.current.messages)).toEqual(['Slow?'])
    expect(result.current).toMatchObject({ busy: true, streaming: 'Half an' })
    await answer(turn, ' answer')
    await waitFor(() => expect(contents(result.current.messages)).toEqual(['Slow?', 'Half an answer']))
  })

  test('a failed question stays with a reason, and can be asked again', async () => {
    const { result } = chat()
    const route = api.routes['POST /api/chat']
    api.routes['POST /api/chat'] = () => { throw new TypeError('Failed to fetch') }
    await act(async () => { await result.current.submit('Hello?') })
    expect(contents(result.current.messages)).toEqual(['Hello?'])
    expect(result.current).toMatchObject({ busy: false, canRetry: true })
    expect(result.current.failure).toMatch(/\w/)
    expect(result.current.failure).not.toContain('Failed to fetch')

    api.routes['POST /api/chat'] = route
    act(() => { void result.current.regenerate() })
    await waitFor(() => expect(result.current).toMatchObject({ failure: null, busy: true }))
    expect(contents(result.current.messages)).toEqual(['Hello?'])
  })
})
