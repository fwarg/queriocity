/** A streaming answer re-renders the list on every frame; the finished messages must sit that out. */
import { describe, expect, test } from 'bun:test'
import { fireEvent, render, screen, withDom } from '../test-support/render.ts'
import type { Message } from '../lib/api.ts'
import { MessageList } from './MessageList.tsx'

withDom()

/** An answer that counts how often its text is read, which only rendering it does. */
function countedAnswer(content: string) {
  const reads = { count: 0 }
  const msg: Message = { id: 'a1', role: 'assistant', get content() { reads.count++; return content } }
  return { msg, reads }
}

describe('MessageList while an answer streams', () => {
  test('finished messages are not rendered again, though the parent passes new callbacks', () => {
    const { msg, reads } = countedAnswer('The **first** answer')
    const messages: Message[] = [{ id: 'q1', role: 'user', content: 'First?' }, msg, { id: 'q2', role: 'user', content: 'Second?' }]
    const frame = (streaming: string) => <MessageList messages={messages} streaming={streaming} onTogglePin={() => {}} />
    const { rerender } = render(frame('The'))
    expect(screen.getByText('first').tagName).toBe('STRONG')
    const afterFirst = reads.count
    expect(afterFirst).toBeGreaterThan(0)
    for (const text of ['The sec', 'The second', 'The second answer']) rerender(frame(text))
    expect(screen.getByText('The second answer')).toBeTruthy()
    expect(reads.count).toBe(afterFirst)
  })

  test('a button calls the parent\'s latest callback, with the message\'s place in the list', () => {
    const calls: string[] = []
    const messages: Message[] = [{ id: 'q1', role: 'user', content: 'First?' }, { id: 'a1', role: 'assistant', content: 'Answer' }]
    const list = (name: string) => <MessageList messages={messages} onTogglePin={i => calls.push(`${name} ${i}`)} />
    const { rerender } = render(list('old'))
    rerender(list('new'))
    for (const button of screen.getAllByTitle(/pin/i)) fireEvent.click(button)
    expect(calls).toEqual(['new 0', 'new 1'])
  })

  test('a changed message is rendered', () => {
    const { rerender } = render(<MessageList messages={[{ role: 'user', content: 'Before' }]} />)
    rerender(<MessageList messages={[{ role: 'user', content: 'After' }]} />)
    expect(screen.queryByText('Before')).toBeNull()
    expect(screen.getByText('After')).toBeTruthy()
  })
})
