import { describe, expect, test } from 'bun:test'
import { sseData } from './sse.ts'

/** A body delivered in the given chunks, so lines can be split across reads. */
const bodyOf = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(c) { for (const s of chunks) c.enqueue(new TextEncoder().encode(s)); c.close() },
})
const collect = async (chunks: string[]) => { const out: unknown[] = []; for await (const x of sseData(bodyOf(chunks))) out.push(x); return out }

describe('sseData', () => {
  test('yields each data line, joined across chunk boundaries', async () => {
    expect(await collect(['data: {"a":1}\n\nda', 'ta: {"b":', '2}\n\n'])).toEqual([{ a: 1 }, { b: 2 }])
  })
  test('skips comments, other fields and malformed JSON', async () => {
    expect(await collect([': ping\n', 'event: x\n', 'data: not json\n', 'data: {"ok":true}\n'])).toEqual([{ ok: true }])
  })
  test('a multi-byte character split between chunks survives', async () => {
    const bytes = new TextEncoder().encode('data: {"s":"å"}\n')
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes.slice(0, 13)); c.enqueue(bytes.slice(13)); c.close() } })
    const out: unknown[] = []; for await (const x of sseData(body)) out.push(x)
    expect(out).toEqual([{ s: 'å' }])
  })
})
