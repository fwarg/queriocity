import { log } from './log.ts'

/** A text/event-stream Response whose background work stops when the client disconnects.
 *
 *  A bare `ReadableStream` has no cancellation hook here: a closed tab leaves the loop doing
 *  expensive indexing or model calls, and the next `enqueue()` throws on the cancelled controller.
 *  `cancel()` aborts the signal passed to `work`, `send` becomes a no-op once closed, and the pipe
 *  is closed at most once. The initial 2KB comment flushes the browser's SSE buffer. */
export function sseResponse(
  label: string,
  work: (send: (event: object) => void, signal: AbortSignal) => Promise<void>,
): Response {
  const encoder = new TextEncoder()
  const abort = new AbortController()
  let ctrl: ReadableStreamDefaultController<Uint8Array> | undefined
  let closed = false

  const send = (event: object) => {
    if (closed || !ctrl) return
    try {
      ctrl.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
    } catch {
      closed = true
      abort.abort()
    }
  }

  const body = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c
      c.enqueue(encoder.encode(': ' + ' '.repeat(2048) + '\n\n'))
    },
    cancel() {
      closed = true
      abort.abort()
    },
  })

  void (async () => {
    try {
      await work(send, abort.signal)
    } catch (e) {
      if (!abort.signal.aborted) log.error(`[${label}]`, e)
    } finally {
      if (!closed) {
        closed = true
        try { ctrl?.close() } catch { /* the consumer already went away */ }
      }
    }
  })()

  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    },
  })
}
