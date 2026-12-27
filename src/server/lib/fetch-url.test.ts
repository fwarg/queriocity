/** Fetching a page's text. The web is a stubbed `fetch` on a public IP address, so nothing is looked up
 *  or sent; Chromium, the fallback for pages the static fetch cannot read, is made to fail to start. */
import { describe, test, expect, beforeAll, beforeEach, afterAll, spyOn } from 'bun:test'
import { chromium } from 'playwright'
import { envOverride } from './test-support/env-override.ts'
import { extractYoutubeVideoId, fetchUrl, fetchUrlAllPages, proxyOption, SCRAPE_MAX_CHARS } from './fetch-url.ts'

const SITE = 'http://93.184.216.34'
const html = (body: string) => new Response(`<html><body>${body}</body></html>`)
/** Text long enough to count as a page, different per word. */
const filler = (word: string, times = 100) => `${word} `.repeat(times)

let pages: Record<string, () => Response> = {}
let requested: string[] = []
const realFetch = globalThis.fetch
const launch = spyOn(chromium, 'launch')
let restoreEnv: () => void

beforeAll(() => {
  restoreEnv = envOverride({ SPEJAREN_URL: '' })
  globalThis.fetch = (async (url: string | URL | Request) => {
    requested.push(String(url))
    return pages[String(url).slice(SITE.length)]?.() ?? new Response('missing', { status: 404 })
  }) as typeof fetch
})
afterAll(() => { globalThis.fetch = realFetch; launch.mockRestore(); restoreEnv() })
beforeEach(() => {
  pages = {}
  requested = []
  launch.mockReset()
  launch.mockRejectedValue(new Error('no browser here'))
})

const textOf = async (path: string) => {
  const res = await fetchUrl(SITE + path)
  if (!res.ok) throw new Error(res.error)
  return res.text
}

describe('fetchUrl', () => {
  test('keeps the text and drops markup, scripts, styles, navigation and comments', async () => {
    pages['/strip'] = () => html(`<nav>Menu</nav><script>var a = 1</script><style>p{}</style><!-- hidden -->
      <p>Fish &amp; chips cost &lt;&nbsp;5</p><p>${filler('body')}</p><footer>Contact</footer>`)
    const text = await textOf('/strip')
    expect(text).toStartWith('Fish & chips cost < 5 body body')
    expect(text).not.toMatch(/Menu|var a|p\{\}|hidden|Contact|<p>/)
  })

  test('stops reading a page that never ends, and caps its text', async () => {
    let chunks = 0
    const chunk = new TextEncoder().encode('word '.repeat(10_000))
    pages['/endless'] = () => new Response(new ReadableStream({ pull(c) { chunks++; c.enqueue(chunk) } }))
    expect((await textOf('/endless')).length).toBe(SCRAPE_MAX_CHARS)
    expect(chunks * chunk.length).toBeLessThan(SCRAPE_MAX_CHARS * 6)
  })

  test('follows a redirect to a public address', async () => {
    pages['/old'] = () => new Response(null, { status: 301, headers: { location: '/new' } })
    pages['/new'] = () => html(filler('moved'))
    expect(await textOf('/old')).toStartWith('moved')
  })

  test('refuses a redirect to an internal address, in the browser too', async () => {
    pages['/bounce'] = () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:11434/api/tags' } })
    expect(await fetchUrl(`${SITE}/bounce`)).toMatchObject({ ok: false })
    expect(requested).toEqual([`${SITE}/bounce`])
    expect(launch).not.toHaveBeenCalled()
  })

  test('refuses an internal address outright', async () => {
    expect(await fetchUrl('http://192.168.1.1/admin')).toMatchObject({ ok: false })
    expect(requested).toEqual([])
  })

  test('gives up on a redirect loop', async () => {
    pages['/loop'] = () => new Response(null, { status: 302, headers: { location: '/loop' } })
    expect((await fetchUrl(`${SITE}/loop`)).ok).toBe(false)
    expect(requested).toHaveLength(6)
  })

  test('tries the browser when the page has too little text or answers with an error', async () => {
    pages['/spa'] = () => html('<div id="root"></div>')
    expect(await fetchUrl(`${SITE}/spa`)).toEqual({ ok: false, error: `Error fetching ${SITE}/spa: no browser here` })
    expect((await fetchUrl(`${SITE}/gone`)).ok).toBe(false)
    expect(launch).toHaveBeenCalledTimes(2)
  })

  test('answers a repeated fetch from its cache', async () => {
    pages['/cached'] = () => html(filler('once'))
    expect(await textOf('/cached')).toBe(await textOf('/cached'))
    expect(requested).toHaveLength(1)
  })
})

describe('fetchUrlAllPages', () => {
  test('reads pages in order up to the limit', async () => {
    pages['/list'] = () => html(filler('first'))
    pages['/list?page=2'] = () => html(filler('second'))
    pages['/list?page=3'] = () => html(filler('third', 200))
    const text = await fetchUrlAllPages(`${SITE}/list`, 2)
    expect(text).toMatch(/^--- Page 1 ---\nfirst[^]*--- Page 2 ---\nsecond/)
    expect(text).not.toContain('third')
  })

  test('stops where the site ignores the page number', async () => {
    pages['/same'] = pages['/same?page=2'] = () => html(filler('same'))
    expect(await fetchUrlAllPages(`${SITE}/same`, 5)).toBe(filler('same').trim())
    expect(requested).toHaveLength(2)
  })

  test('stops at a page as long as the one before, or a missing one', async () => {
    pages['/files'] = () => html(filler('aaaa'))
    pages['/files?page=2'] = () => html(filler('bbbb'))
    expect(await fetchUrlAllPages(`${SITE}/files`, 5)).not.toContain('bbbb')
    pages['/one'] = () => html(filler('alone'))
    expect(await fetchUrlAllPages(`${SITE}/one`, 5)).toBe(filler('alone').trim())
  })

  test('returns the reason when the first page fails', async () => {
    expect(await fetchUrlAllPages(`${SITE}/nothing`)).toStartWith(`Error fetching ${SITE}/nothing`)
  })
})

describe('FETCH_PROXY_URL', () => {
  test('a proxy the static fetch cannot use is refused, never skipped', () => {
    expect(proxyOption(undefined)).toEqual({})
    expect(proxyOption('http://proxy:8118')).toEqual({ proxy: 'http://proxy:8118' })
    expect(() => proxyOption('socks5://127.0.0.1:9050')).toThrow()
  })

  // In a process of its own: the setting is read when the module loads.
  test('a page is requested through the proxy', async () => {
    const seen: string[] = []
    const proxy = Bun.serve({ port: 0, fetch: req => { seen.push(req.url); return html(filler('proxied')) } })
    try {
      const child = Bun.spawn([process.execPath, '--no-env-file', '-e',
        `const { fetchUrl } = await import('./fetch-url.ts'); console.log(JSON.stringify(await fetchUrl('${SITE}/x'))); process.exit(0)`], {
        cwd: import.meta.dir,
        env: { PATH: process.env.PATH, DB_PATH: ':memory:', JWT_SECRET: 'test', SPEJAREN_URL: '', FETCH_PROXY_URL: `http://127.0.0.1:${proxy.port}` },
        stdout: 'pipe', stderr: 'pipe',
      })
      const out = await new Response(child.stdout).text()
      expect(out).toContain('proxied proxied')
      // Bun 1.3 writes the default :80 into the proxy request URL; compare normalized URLs.
      expect(seen.map(u => new URL(u).href)).toEqual([`${SITE}/x`])
    } finally {
      proxy.stop(true)
    }
  }, 15_000)
})

test('a YouTube video is recognised in each form its links take', () => {
  for (const url of ['https://www.youtube.com/watch?v=abc123&t=4', 'https://youtu.be/abc123?si=x', 'https://youtube.com/shorts/abc123', 'https://www.youtube.com/embed/abc123']) {
    expect(extractYoutubeVideoId(url)).toBe('abc123')
  }
  expect(extractYoutubeVideoId('https://example.com/watch?v=abc123')).toBeNull()
  expect(extractYoutubeVideoId('not a url')).toBeNull()
})
