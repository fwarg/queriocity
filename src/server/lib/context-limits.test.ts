/** Context limits follow the model that runs, under the admin's ceilings. */
import './test-support/test-env.ts'
import { afterEach, describe, expect, test } from 'bun:test'
import { sqlite, setAppSetting } from './db.ts'
import { attachmentCeilingChars, contextLimitChars, shareSettingKey, withAttachmentLimit } from './context-limits.ts'
import { MIN_URL_CONTEXT_CHARS, SCRAPE_MAX_CHARS } from './fetch-url.ts'
import { meterBudgetChars, TRUNCATED_NOTE } from './trim-messages.ts'
import { ATTACHMENT_HARD_MAX_CHARS } from '../../shared/context-limits.ts'

afterEach(() => sqlite.run(`DELETE FROM app_settings WHERE key IN ('rss_feed_chars_budget', 'attachment_chars', 'fetch_max_url_context_chars', 'rss_context_share', 'attachment_context_share', 'url_context_share')`))

describe('contextLimitChars', () => {
  for (const [tokens, expected] of [[8192, 0.5], [32_768, 0.5], [262_144, null]] as const) {
    test(`a ${tokens}-token model gets ${expected ? 'its share' : 'the ceiling'}`, async () => {
      await setAppSetting('rss_feed_chars_budget', '400000')
      expect(await contextLimitChars('rss', tokens)).toBe(expected ? Math.floor(meterBudgetChars(tokens) * expected) : 400_000)
    })
  }

  test('without a ceiling a large model gets its whole share', async () => {
    await setAppSetting('rss_feed_chars_budget', '0')
    await setAppSetting(shareSettingKey('rss'), '20')
    expect(await contextLimitChars('rss', 1_000_000)).toBe(Math.floor(meterBudgetChars(1_000_000) * 0.2))
  })

  test('a page is never cut below what is worth reading, nor promised more than is fetched', async () => {
    await setAppSetting('fetch_max_url_context_chars', '0')
    expect(await contextLimitChars('url', 2048)).toBe(MIN_URL_CONTEXT_CHARS)
    expect(await contextLimitChars('url', 4_000_000)).toBe(SCRAPE_MAX_CHARS)
  })

  test('attaching a file cuts at the ceiling, or at the hard maximum without one', async () => {
    await setAppSetting('attachment_chars', '200000')
    expect(await attachmentCeilingChars()).toBe(200_000)
    await setAppSetting('attachment_chars', '0')
    expect(await attachmentCeilingChars()).toBe(ATTACHMENT_HARD_MAX_CHARS)
  })
})

describe('withAttachmentLimit', () => {
  test('cuts each attachment to the share, keeping the question, the names and short attachments', async () => {
    await setAppSetting('attachment_chars', '1000')
    const long = 'x'.repeat(5000)
    const msgs = [{ role: 'user', content: `Compare\n\n---\n[a.txt]\n${long}\n\n---\n[b.txt]\nshort` }, { role: 'assistant', content: long }]
    expect(await withAttachmentLimit(msgs, 32_768)).toEqual([
      { role: 'user', content: `Compare\n\n---\n[a.txt]\n${'x'.repeat(1000)}${TRUNCATED_NOTE}\n\n---\n[b.txt]\nshort` },
      msgs[1],
    ])
    expect(msgs[0].content).toContain(long)
  })
})
