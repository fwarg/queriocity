/** The JSON payload of each `data:` line in a server-sent event stream, in order.
 *  Lines that are not JSON are skipped. On exit the reader is released, or with `cancel` the
 *  stream is cancelled, so a consumer that stops early also ends the request. */
export async function* sseData<T>(body: ReadableStream<Uint8Array>, { cancel = false } = {}): AsyncGenerator<T> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        let payload: T
        try { payload = JSON.parse(line.slice(6)) as T } catch { continue }
        yield payload
      }
    }
  } finally {
    if (cancel) reader.cancel().catch(() => {})
    else reader.releaseLock()
  }
}
