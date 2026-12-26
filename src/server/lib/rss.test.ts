/** Turning news feeds into search results: both formats, untidy markup, failures and the size budget. */
import { describe, test, expect, beforeEach, afterAll } from 'bun:test'
import { FEED_CATALOG, fetchSelectedFeeds, maxArticleAgeDays } from './rss.ts'

const [A, B] = FEED_CATALOG[0].sources
let feeds: Record<string, () => Response> = {}
const realFetch = globalThis.fetch
beforeEach(() => {
  feeds = {}
  globalThis.fetch = (async (url: string | URL | Request) => feeds[String(url)]?.() ?? new Response('', { status: 404 })) as typeof fetch
})
afterAll(() => { globalThis.fetch = realFetch })

const read = (xml: string, budget?: number) => {
  feeds[A.rss] = () => new Response(xml)
  return fetchSelectedFeeds([A.name], budget)
}
/** An item's text without the line naming its source. */
const body = (content: string) => content.split('\n').slice(1).join('\n')

describe('reading a feed', () => {
  test('RSS: plain and CDATA text, with markup and entities removed', async () => {
    const items = await read(`<rss><channel><title>Channel</title>
      <item><title>Tom &amp; Jerry</title><link>https://n.example/1</link><description><![CDATA[<p>A <b>bold</b> claim</p>]]></description></item>
      <item><title><![CDATA[Second]]></title><link>https://n.example/2</link><content:encoded><![CDATA[Full text]]></content:encoded><description>Teaser</description></item>
    </channel></rss>`)
    expect(items.map(i => [i.title, i.url, body(i.content!)])).toEqual([
      ['Tom & Jerry', 'https://n.example/1', 'A bold claim'],
      ['Second', 'https://n.example/2', 'Full text'],
    ])
    expect(items[0].content).toStartWith(`[${A.name} · ${A.topic}`)
  })

  test('Atom: the link is an attribute', async () => {
    const items = await read(`<feed><entry><title type="html">Entry</title><link rel="alternate" href="https://n.example/a"/><summary>Short</summary></entry></feed>`)
    expect(items.map(i => [i.title, i.url, body(i.content!)])).toEqual([['Entry', 'https://n.example/a', 'Short']])
  })

  test('CDATA on a line of its own is still text', async () => {
    const [item] = await read(`<item><title>\n  <![CDATA[Headline]]>\n</title><link>https://n.example/1</link><description>\n<![CDATA[<p>Story</p>]]>\n</description></item>`)
    expect(item.title).toBe('Headline')
    expect(body(item.content!)).toBe('Story')
  })

  test('an escaped & in a link is part of the address', async () => {
    const [item] = await read(`<item><title>T</title><link>https://n.example/?a=1&amp;b=2</link></item>`)
    expect(item.url).toBe('https://n.example/?a=1&b=2')
  })

  test('an item without a link falls back to its guid; one without a title is dropped', async () => {
    const items = await read(`<item><title>T</title><guid>https://n.example/g</guid></item><item><link>https://n.example/2</link></item>`)
    expect(items.map(i => i.url)).toEqual(['https://n.example/g'])
  })

  test('something that is not a feed gives nothing', async () => {
    expect(await read('<html><body>Sign in</body></html>')).toEqual([])
    expect(await read('<rss><item><title>Cut o')).toEqual([])
  })
})

describe('old articles', () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
  const item = (title: string, date = '') => `<item><title>${title}</title><link>https://n.example/${title}</link>${date}</item>`
  const titles = async (xml: string, maxAge?: number) => {
    feeds[A.rss] = () => new Response(xml)
    return (await fetchSelectedFeeds([A.name], undefined, maxAge)).map(i => i.title)
  }

  test('are skipped in every date format, before the item limit applies', async () => {
    const old = Array.from({ length: 15 }, (_, i) => item(`Old${i}`, `<pubDate>${daysAgo(400).toUTCString()}</pubDate>`)).join('')
    expect(await titles(old + item('Rss', `<pubDate>${daysAgo(1).toUTCString()}</pubDate>`)
      + item('Cdata', `<pubDate><![CDATA[${daysAgo(1).toUTCString()}]]></pubDate>`)
      + item('Dc', `<dc:date>${daysAgo(1).toISOString()}</dc:date>`))).toEqual(['Rss', 'Cdata', 'Dc'])
    const entry = (title: string, n: number) => `<entry><title>${title}</title><updated>${daysAgo(n).toISOString()}</updated></entry>`
    expect(await titles(entry('New', 1) + entry('Old', 5))).toEqual(['New'])
  })

  test('undated ones are as old as the newest dated one, and kept when nothing is dated', async () => {
    const dated = (n: number) => item('Dated', `<pubDate>${daysAgo(n).toUTCString()}</pubDate>`)
    expect(await titles(item('Undated') + dated(990))).toEqual([])
    expect(await titles(item('Undated') + dated(1))).toEqual(['Undated', 'Dated'])
    expect(await titles(item('Undated') + item('Garbled', '<pubDate>soon</pubDate>'))).toEqual(['Undated', 'Garbled'])
  })

  test('the limit follows the interval of a monitor that runs less often', async () => {
    expect([60, 1440, 10080].map(maxArticleAgeDays)).toEqual([3, 3, 8])
    const week = item('Week', `<pubDate>${daysAgo(7).toUTCString()}</pubDate>`)
    expect(await titles(week, maxArticleAgeDays(1440))).toEqual([])
    expect(await titles(week, maxArticleAgeDays(10080))).toEqual(['Week'])
  })
})

describe('reading several feeds', () => {
  const feed = (n: number, chars = 2000) => () => new Response(Array.from({ length: n }, (_, i) =>
    `<item><title>Item ${i}</title><link>https://n.example/${i}</link><description>${'x'.repeat(chars)}</description></item>`).join(''))

  test('one that fails, or is unknown, does not cost the others', async () => {
    feeds[A.rss] = () => { throw new Error('unreachable') }
    feeds[B.rss] = feed(1)
    const items = await fetchSelectedFeeds([A.name, 'No such paper', B.name])
    expect(items).toHaveLength(1)
    expect(items[0].content).toContain(B.name)
    expect(await fetchSelectedFeeds([])).toEqual([])
  })

  test('the newest of every feed comes before the second of any', async () => {
    feeds[A.rss] = feed(3)
    feeds[B.rss] = feed(2)
    const items = await fetchSelectedFeeds([A.name, B.name])
    expect(items.map(i => i.title)).toEqual(['Item 0', 'Item 0', 'Item 1', 'Item 1', 'Item 2'])
    expect(items[1].content).toContain(B.name)
  })

  test('the budget sets how many items and how much of each', async () => {
    feeds[A.rss] = feeds[B.rss] = feed(20)
    const sizes = async (budget: number) => (await fetchSelectedFeeds([A.name, B.name], budget)).map(i => body(i.content!).length)
    expect(await sizes(50_000)).toEqual(Array(20).fill(800))
    expect(await sizes(3200)).toEqual(Array(4).fill(800))
    expect(await sizes(800)).toEqual(Array(2).fill(400))
  })
})
