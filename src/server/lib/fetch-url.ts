import { chromium, type Browser, type BrowserContext } from 'playwright'
import { YoutubeTranscript } from 'youtube-transcript'
import { generateText } from 'ai'
import { getSmallModel, SMALL_MODEL_INPUT_CHARS, CHARS_PER_TOKEN } from './llm.ts'
import { assertFetchableUrl, BlockedUrlError } from './url-guard.ts'
import { fetchIndexedDocument } from './search/index.ts'
import { log } from './log.ts'
import { config } from './config.ts'

const MAX_CHARS = config.fetchMaxChars
// Shorter text counts as no page: the static fetch falls back to Playwright, pagination stops, and
// a search provider's indexed copy is passed over for a live fetch.
const MIN_PAGE_CHARS = 300
// Hard ceiling on bytes read off the wire, well above MAX_CHARS to leave room for markup:
// the char cap is applied after stripping, so without this a huge page is fully buffered first.
const MAX_BODY_BYTES = MAX_CHARS * 5
const MAX_REDIRECTS = 5
// Applies per attempt (static, then Playwright), so an unreachable site costs at most roughly
// double this before the model is told the fetch failed.
const FETCH_TIMEOUT_MS = config.fetchTimeoutMs
const PROXY_URL = config.fetchProxyUrl

/** Bun's `proxy` fetch option for FETCH_PROXY_URL. Throws for a proxy Bun's fetch cannot use (SOCKS), so
 *  the caller falls back to Playwright, which can, instead of connecting directly.
 *  Not undici's ProxyAgent: under Bun that is an empty stub, and the request bypasses the proxy. */
export function proxyOption(proxyUrl: string | undefined): { proxy?: string } {
  if (!proxyUrl) return {}
  if (/^https?:/i.test(proxyUrl)) return { proxy: proxyUrl }
  throw new Error('static fetch supports only http(s) proxies')
}

const proxiedFetch = (async (input: string | URL | Request, init?: RequestInit) =>
  fetch(input, { ...init, ...proxyOption(PROXY_URL) })) as typeof fetch

const CACHE_TTL_MS = 5 * 60 * 1000
/** A fetched page's text, or why there is none. `error` is worded for the model, which is handed it
 *  as a failed fetch_url result. A type rather than a sentinel string: page text beginning with
 *  "Error" (an article on error handling, say) used to be taken for a failed fetch. */
export type FetchedPage = { ok: true; text: string } | { ok: false; error: string }

const page = (text: string): FetchedPage => ({ ok: true, text })
const failed = (url: string, reason: unknown): FetchedPage =>
  ({ ok: false, error: `Error fetching ${url}: ${reason instanceof Error ? reason.message : String(reason)}` })

const fetchCache = new Map<string, { result: FetchedPage; ts: number }>()
// Entries hold whole page bodies, so this is a memory bound, not just hygiene.
const FETCH_CACHE_MAX_ENTRIES = 200
const DEFAULT_MAX_PAGES = config.fetchMaxPages

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(nav|header|footer|aside|menu)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

class HttpError extends Error {
  constructor(public status: number) { super(`HTTP ${status}`) }
}

/** Reads a body up to MAX_BODY_BYTES, then abandons the rest of the stream. */
async function readCapped(res: { body: ReadableStream<Uint8Array> | null; text: () => Promise<string> }): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) return res.text()
  const chunks: Uint8Array[] = []
  let total = 0
  while (total < MAX_BODY_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.length
  }
  await reader.cancel().catch(() => {})
  return new TextDecoder().decode(Buffer.concat(chunks))
}

/** Redirects are followed manually so every hop can be re-checked: a single guard on the
 *  original URL is trivially bypassed by a public page that 302s to an internal address. */
async function fetchStatic(url: string): Promise<string> {
  let current = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await proxiedFetch(current, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'sv-SE,sv;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) throw new HttpError(res.status)
      current = new URL(location, current).toString()
      await assertFetchableUrl(current)
      continue
    }
    if (!res.ok) throw new HttpError(res.status)
    return stripHtml(await readCapped(res))
  }
  throw new Error(`too many redirects (>${MAX_REDIRECTS})`)
}

// Chromium takes ~1s to start, so it is launched once and shared; each fetch still gets its
// own context, keeping cookies and storage isolated between pages. Closed again after an idle
// period so a mostly-static path doesn't hold a browser resident forever.
const BROWSER_IDLE_MS = 5 * 60 * 1000
let sharedBrowser: Browser | null = null
let browserIdleTimer: ReturnType<typeof setTimeout> | null = null
let activeContexts = 0

async function getBrowser(): Promise<Browser> {
  if (sharedBrowser?.isConnected()) return sharedBrowser
  sharedBrowser = await chromium.launch({
    headless: true,
    args: ['--disable-blink-features=AutomationControlled'],
  })
  log.debug('  [fetch-url] launched shared chromium')
  return sharedBrowser
}

function scheduleBrowserClose(): void {
  if (browserIdleTimer) clearTimeout(browserIdleTimer)
  browserIdleTimer = setTimeout(() => {
    if (activeContexts > 0 || !sharedBrowser) return
    const browser = sharedBrowser
    sharedBrowser = null
    browser.close()
      .then(() => log.debug('  [fetch-url] closed idle chromium'))
      .catch(() => {})
  }, BROWSER_IDLE_MS)
  browserIdleTimer.unref?.()
}

/** Resource types a text extraction never needs; dropped unchecked, which also removes the usual
 *  beacon channel (an image URL carrying data). */
const SKIPPED_RESOURCE_TYPES = new Set(['image', 'media', 'font'])

/** What to do with one request from a Playwright page: `allow`, `skip` (not needed), or why it is blocked. */
export async function requestVerdict(url: string, resourceType: string): Promise<'allow' | 'skip' | string> {
  if (SKIPPED_RESOURCE_TYPES.has(resourceType)) return 'skip'
  // Inline content: nothing leaves the browser.
  if (/^(data|blob):/i.test(url)) return 'allow'
  try {
    await assertFetchableUrl(url)
    return 'allow'
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

async function fetchWithPlaywright(url: string): Promise<string> {
  const browser = await getBrowser()
  activeContexts++
  let ctx: BrowserContext | null = null
  try {
    const ctxOptions = {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
      // A service worker's requests bypass ctx.route below, so the page may not register one.
      serviceWorkers: 'block' as const,
      ...(PROXY_URL ? { proxy: { server: PROXY_URL } } : {}),
    }
    ctx = await browser.newContext(ctxOptions)
    await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }) })
    // Every request the page makes is checked, not only navigations: Playwright follows redirects
    // internally, and the page's own scripts could otherwise reach the LAN or carry text out.
    await ctx.route('**/*', async (route) => {
      const request = route.request()
      const verdict = await requestVerdict(request.url(), request.resourceType())
      if (verdict === 'allow') return route.continue()
      if (verdict !== 'skip') log.warn(`  [fetch-url] blocked playwright ${request.resourceType()} to ${request.url().slice(0, 200)}: ${verdict}`)
      await route.abort('blockedbyclient')
    })
    // Not routed by ctx.route, and never needed to read a page's text.
    await ctx.routeWebSocket(/.*/, ws => ws.close())
    const page = await ctx.newPage()
    await page.goto(url, { waitUntil: 'networkidle', timeout: FETCH_TIMEOUT_MS })
    const text = await page.evaluate(() => document.body.innerText)
    return text.replace(/\s+/g, ' ').trim()
  } finally {
    // The browser outlives this call now, so the context must always be released — a failed
    // goto would otherwise leak a live context for the process lifetime.
    await ctx?.close().catch(() => {})
    activeContexts--
    scheduleBrowserClose()
  }
}

export function extractYoutubeVideoId(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.hostname === 'youtu.be') return u.pathname.slice(1).split('?')[0] || null
    if (u.hostname.endsWith('youtube.com')) {
      if (u.pathname === '/watch') return u.searchParams.get('v')
      const m = u.pathname.match(/\/(?:shorts|embed|v)\/([^/?]+)/)
      if (m) return m[1]
    }
    return null
  } catch { return null }
}

/** Long enough for a real article path, short enough not to swamp a list row or a citation label. */
const MAX_URL_LABEL_CHARS = 120

/** The title an ingested page carries in the library, and in every citation that quotes it.
 *
 *  Not a filename despite living in the `filename` column — nothing writes it to disk or reads an
 *  extension from it, so it keeps the punctuation that makes a URL legible. The previous form
 *  concatenated the host with only the *last* path segment and no separator, which turned
 *  `https://github.com/lfnovo/open-notebook` into `github.comopen-notebook.txt`: unreadable, and
 *  ambiguous too, since every owner's repo of the same name produced the same title. */
export function urlLabel(url: string): string {
  const videoId = extractYoutubeVideoId(url)
  if (videoId) return `YouTube ${videoId}`
  try {
    const u = new URL(url)
    return (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search).slice(0, MAX_URL_LABEL_CHARS)
  } catch {
    return url.slice(0, MAX_URL_LABEL_CHARS)
  }
}

export async function fetchUrl(url: string): Promise<FetchedPage> {
  try {
    await assertFetchableUrl(url)
  } catch (err) {
    log.warn(`  [fetch-url] blocked ${url} — ${err instanceof Error ? err.message : String(err)}`)
    return failed(url, err)
  }

  const cached = fetchCache.get(url)
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    log.debug(`  [fetch-url] cache hit: ${url}`)
    return cached.result
  }
  const start = performance.now()
  const cache = (result: FetchedPage) => {
    const now = Date.now()
    if (fetchCache.size >= FETCH_CACHE_MAX_ENTRIES) {
      for (const [k, v] of fetchCache) if (now - v.ts >= CACHE_TTL_MS) fetchCache.delete(k)
      if (fetchCache.size >= FETCH_CACHE_MAX_ENTRIES) fetchCache.clear()
    }
    fetchCache.set(url, { result, ts: now })
    return result
  }

  const videoId = extractYoutubeVideoId(url)
  if (videoId) {
    try {
      const segments = await YoutubeTranscript.fetchTranscript(videoId, { fetch: proxiedFetch })
      const text = segments.map(s => s.text).join(' ').replace(/\s+/g, ' ').trim()
      const result = text.slice(0, MAX_CHARS)
      log.debug(`  [fetch-url] youtube transcript ${videoId} — ${result.length}${text.length > MAX_CHARS ? ` chars (truncated from ${text.length})` : ' chars'} in ${(performance.now() - start).toFixed(0)}ms`)
      return cache(page(result))
    } catch (e) {
      log.debug(`  [fetch-url] youtube transcript failed (${e}), falling back to static fetch`)
    }
  }

  // A search provider's indexed copy (spejaren's) first: already extracted, and no page load. The
  // lookup goes to the provider by the original URL, which assertFetchableUrl has already cleared.
  const indexed = await fetchIndexedDocument(url)
  if (indexed && indexed.text.length >= MIN_PAGE_CHARS) {
    const result = indexed.text.slice(0, MAX_CHARS)
    log.debug(`  [fetch-url] ${indexed.provider} ${url} — ${result.length} chars in ${(performance.now() - start).toFixed(0)}ms`)
    return cache(page(result))
  }

  try {
    const text = await fetchStatic(url)
    if (text.length >= MIN_PAGE_CHARS) {
      const result = text.slice(0, MAX_CHARS)
      log.debug(`  [fetch-url] static ${url} — ${result.length}${text.length > MAX_CHARS ? ` chars (truncated from ${text.length})` : ' chars'} in ${(performance.now() - start).toFixed(0)}ms`)
      return cache(page(result))
    }
    log.debug(`  [fetch-url] static fetch short (${text.length} chars), trying Playwright`)
  } catch (err) {
    // A blocked redirect target must not fall through to Playwright, which would follow it.
    if (err instanceof BlockedUrlError) {
      log.warn(`  [fetch-url] blocked redirect from ${url} — ${err.message}`)
      return failed(url, err)
    }
    if (err instanceof HttpError && PROXY_URL) {
      // With a proxy (Tor), HTTP errors mean the exit node is blocked — Playwright would also fail or timeout
      log.debug(`  [fetch-url] HTTP ${err.status} via proxy — skipping Playwright`)
      return cache(failed(url, `HTTP ${err.status}`))
    }
    log.debug(`  [fetch-url] static fetch failed: ${err}, trying Playwright`)
  }
  try {
    const text = await fetchWithPlaywright(url)
    const result = text.slice(0, MAX_CHARS)
    log.debug(`  [fetch-url] playwright ${url} — ${result.length}${text.length > MAX_CHARS ? ` chars (truncated from ${text.length})` : ' chars'} in ${(performance.now() - start).toFixed(0)}ms`)
    return cache(page(result))
  } catch (err) {
    log.debug(`  [fetch-url] playwright failed: ${err}`)
    return cache(failed(url, err))
  }
}

function buildPageUrl(url: string, page: number): string {
  const u = new URL(url)
  u.searchParams.set('page', String(page))
  return u.toString()
}

export async function fetchUrlAllPages(url: string, maxPages = DEFAULT_MAX_PAGES): Promise<string> {
  log.debug(`  [fetch-url] page 1: ${url}`)
  const firstPage = await fetchUrl(url)
  if (!firstPage.ok) return firstPage.error
  const first = firstPage.text

  const limit = maxPages === 0 ? Infinity : maxPages
  const pages = [first]
  const seen = new Set([first])
  for (let p = 2; p <= limit; p++) {
    const pageUrl = buildPageUrl(url, p)
    log.debug(`  [fetch-url] page ${p}: ${pageUrl}`)
    const next = await fetchUrl(pageUrl)
    const content = next.ok ? next.text : ''
    if (content.length < MIN_PAGE_CHARS) {
      log.debug(`  [fetch-url] page ${p} empty/error — stopping at ${p - 1} pages`)
      break
    }
    if (seen.has(content)) {
      log.debug(`  [fetch-url] page ${p} duplicate — site ignores page param, stopping at ${p - 1} pages`)
      break
    }
    // Same length as previous page = near-duplicate (e.g. file-listing pagination with same structure)
    if (content.length === pages[pages.length - 1].length) {
      log.debug(`  [fetch-url] page ${p} same length as previous — non-content pagination, stopping at ${p - 1} pages`)
      break
    }
    seen.add(content)
    pages.push(content)
  }

  log.debug(`  [fetch-url] fetched ${pages.length} page(s) total for ${url}`)
  if (pages.length === 1) return first
  return pages.map((p, i) => `--- Page ${i + 1} ---\n${p}`).join('\n\n')
}

// Max chunks to process serially (covers up to MAX_SUMMARIZE_CHUNKS × SMALL_MODEL_INPUT_CHARS chars)
const MAX_SUMMARIZE_CHUNKS = config.fetchSummarizeMaxChunks
/** Hard cap per URL regardless of budget — prevents one URL consuming the whole context.
 *
 *  The env var is the default only: Admin → Settings overrides it, and callers pass the resolved
 *  value in. Kept exported so the admin route can show what an unset setting resolves to. */
export const DEFAULT_MAX_URL_CONTEXT_CHARS = config.fetchMaxUrlContextChars
// Floor per URL when a budget is split across many URLs — below this, summarizing/truncating isn't worth it
export const MIN_URL_CONTEXT_CHARS = 8000
/** The raw scrape ceiling, exported so the admin route can refuse a per-URL cap above it. */
export const SCRAPE_MAX_CHARS = MAX_CHARS

if (MAX_CHARS < DEFAULT_MAX_URL_CONTEXT_CHARS) {
  log.warn(`[fetch-url] misconfiguration: FETCH_MAX_CHARS (${MAX_CHARS}) is less than FETCH_MAX_URL_CONTEXT_CHARS (${DEFAULT_MAX_URL_CONTEXT_CHARS}). The raw scrape ceiling will clip content before the context cap or summarizer ever run, effectively disabling both for single-page fetches. Set FETCH_MAX_CHARS >= FETCH_MAX_URL_CONTEXT_CHARS.`)
}

/** Least a summary must shrink its input to be worth generating.
 *
 *  Below roughly this, the model is paraphrasing rather than summarizing: it costs a round trip per
 *  chunk, it loses facts the way any rewrite does, and it saves little. Truncation is cheaper and
 *  keeps the head verbatim, so that is what the caller falls back to. */
const MIN_SUMMARY_RATIO = 3

/** Whether summarizing can beat truncation by enough to justify the small-model calls. */
export const worthSummarizing = (contentChars: number, targetChars: number): boolean =>
  contentChars >= targetChars * MIN_SUMMARY_RATIO

/** Output allowance for one chunk: small enough to fit the caller's cap once every chunk is
 *  summarized, and small enough to be a real summary of the chunk it came from.
 *
 *  Both halves are needed. The cap alone says nothing about how much input this chunk holds — for
 *  content just over the cap it permits a "summary" the size of its own source. The ratio alone
 *  says nothing about the context budget. */
const chunkSummaryChars = (chunkChars: number, targetChars: number, numChunks: number): number =>
  Math.min(Math.floor(targetChars / numChunks), Math.floor(chunkChars / MIN_SUMMARY_RATIO))

/** What had to be done to a page to fit it in the model's context, for the activity log.
 *
 *  Reported rather than only logged server-side: `unread` in particular changes how an answer
 *  should be read. "The page does not mention it" means something different when a third of the
 *  page was never looked at, and the user is the only one who can judge that. */
export interface UrlOutcome {
  action: 'summarized' | 'truncated'
  from: number
  to: number
  /** Chars never read at all, because the summarizer's chunk cap could not cover them. Zero for
   *  truncation, where the cut is already implied by `from` → `to`. */
  unread: number
}

export interface ProcessedUrl {
  url: string
  content: string
  /** Absent when the page fitted as-is. */
  outcome?: UrlOutcome
}

const kchars = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/** One-line prose for the activity log, e.g. `summarized 90k → 12k, 21k unread`. */
export function describeOutcome(o: UrlOutcome): string {
  const unread = o.unread > 0 ? `, ${kchars(o.unread)} unread` : ''
  return `${o.action} ${kchars(o.from)} → ${kchars(o.to)}${unread}`
}

/** Output: the summary as plain text, no preamble. `targetChars` is advisory; maxOutputTokens bounds it. */
const sectionSummarySystem = (targetChars: number) =>
  `Summarize this section of a web page concisely, preserving all technically important facts. Output only the summary, no preamble. Target approximately ${targetChars} characters.`

export async function summarizeContent(url: string, content: string, targetChars: number): Promise<{ content: string; unread: number }> {
  const hostname = new URL(url).hostname
  const start = performance.now()
  const numChunks = Math.min(MAX_SUMMARIZE_CHUNKS, Math.ceil(content.length / SMALL_MODEL_INPUT_CHARS))
  // MAX_SUMMARIZE_CHUNKS bounds cost, so a long enough page cannot be covered. Saying so in the
  // returned text is the point: a summary that stops two thirds of the way through is indistinguish-
  // able from a page that simply ended there, and the model will answer "the page does not mention
  // it" about a section nobody read.
  const covered = Math.min(content.length, numChunks * SMALL_MODEL_INPUT_CHARS)
  const unreadNote = covered < content.length
    ? `\n[Only the first ${covered} of ${content.length} characters of this page were read; the rest was not summarized and may contain relevant information.]`
    : ''
  const summaries: string[] = []
  try {
    for (let i = 0; i < numChunks; i++) {
      const chunk = content.slice(i * SMALL_MODEL_INPUT_CHARS, (i + 1) * SMALL_MODEL_INPUT_CHARS)
      const perChunkChars = chunkSummaryChars(chunk.length, targetChars, numChunks)
      const { text } = await generateText({
        model: getSmallModel(),
        system: sectionSummarySystem(perChunkChars),
        prompt: chunk,
        // The target above is an instruction a model may ignore; this is the bound that holds.
        maxOutputTokens: Math.ceil(perChunkChars / CHARS_PER_TOKEN),
      })
      summaries.push(text)
    }
    const combined = summaries.join('\n\n')
    // Backstop: maxOutputTokens bounds each chunk, but the token→char ratio is an estimate, so the
    // total can still land over the cap this whole path exists to enforce. The note is subtracted
    // from the room rather than appended after it, so the warning survives its own clamp.
    const room = targetChars - unreadNote.length
    const capped = combined.length > room
      ? combined.slice(0, room) + '\n[summary truncated to fit context]'
      : combined
    log.debug(`  [fetch-url] summarised ${hostname}: ${covered}/${content.length} chars read → ${capped.length + unreadNote.length} chars (${numChunks} chunks) in ${(performance.now() - start).toFixed(0)}ms`)
    return { content: capped + unreadNote, unread: content.length - covered }
  } catch (err) {
    log.warn(`  [fetch-url] summarise failed for ${hostname}: ${err}`)
    return { content: content.slice(0, targetChars) + '\n[content truncated to fit context]', unread: 0 }
  }
}

export async function processUrlsForContext(
  urls: Array<{ url: string; content: string }>,
  budgetChars: number,
  summarize: boolean,
  maxUrlChars = DEFAULT_MAX_URL_CONTEXT_CHARS,
): Promise<ProcessedUrl[]> {
  if (!urls.length) return urls
  const perUrlChars = Math.min(maxUrlChars, Math.max(MIN_URL_CONTEXT_CHARS, Math.floor(budgetChars / urls.length)))
  return Promise.all(urls.map(async ({ url, content }) => {
    if (content.length <= perUrlChars) return { url, content }
    const hostname = new URL(url).hostname
    if (summarize && worthSummarizing(content.length, perUrlChars)) {
      const { content: summary, unread } = await summarizeContent(url, content, perUrlChars)
      return { url, content: summary, outcome: { action: 'summarized' as const, from: content.length, to: summary.length, unread } }
    }
    const truncated = content.slice(0, perUrlChars) + '\n[content truncated to fit context]'
    // The reason is logged, not just the outcome: with summarizing enabled, a run that truncates
    // anyway otherwise looks like the toggle is broken.
    const why = summarize ? 'truncated — too close to the cap for summarizing to be worth it' : 'truncated'
    log.debug(`  [fetch-url] content for ${hostname}: ${content.length} → ${truncated.length} chars (${why})`)
    return { url, content: truncated, outcome: { action: 'truncated' as const, from: content.length, to: truncated.length, unread: 0 } }
  }))
}
