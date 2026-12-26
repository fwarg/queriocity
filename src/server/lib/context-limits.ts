/** The admin's context limits, applied to the model that runs. */

import { getNumberSetting } from './db.ts'
import { DEFAULT_MAX_URL_CONTEXT_CHARS, MIN_URL_CONTEXT_CHARS, SCRAPE_MAX_CHARS } from './fetch-url.ts'
import { meterBudgetChars, TRUNCATED_NOTE } from './trim-messages.ts'
import { ATTACHMENT_HARD_MAX_CHARS, DEFAULT_SHARE_PERCENT, limitCharsFor, type ContextLimit, type ContextLimitKind } from '../../shared/context-limits.ts'
import { limitAttachments } from '../../shared/context.ts'
import { log } from './log.ts'

/** The ceilings keep the names they had when they were the whole limit, so saved values carry over. */
const SETTINGS: Record<ContextLimitKind, { share: string; ceiling: string; defaultCeiling: number }> = {
  rss: { share: 'rss_context_share', ceiling: 'rss_feed_chars_budget', defaultCeiling: 50_000 },
  attachment: { share: 'attachment_context_share', ceiling: 'attachment_chars', defaultCeiling: 20_000 },
  url: { share: 'url_context_share', ceiling: 'fetch_max_url_context_chars', defaultCeiling: DEFAULT_MAX_URL_CONTEXT_CHARS },
}
export const shareSettingKey = (kind: ContextLimitKind) => SETTINGS[kind].share

export async function contextLimit(kind: ContextLimitKind): Promise<ContextLimit> {
  const { share, ceiling, defaultCeiling } = SETTINGS[kind]
  const [sharePercent, ceilingChars] = await Promise.all([getNumberSetting(share, DEFAULT_SHARE_PERCENT[kind]), getNumberSetting(ceiling, defaultCeiling)])
  return { sharePercent, ceilingChars }
}

/** Most characters of this kind of content for a model with this context window. */
export async function contextLimitChars(kind: ContextLimitKind, contextTokens: number): Promise<number> {
  const chars = limitCharsFor(meterBudgetChars(contextTokens), await contextLimit(kind))
  // A page cut below the minimum is not worth reading, and no more than the scrape ceiling was fetched.
  return kind === 'url' ? Math.min(SCRAPE_MAX_CHARS, Math.max(MIN_URL_CONTEXT_CHARS, chars)) : chars
}

/** Most characters taken from a file when it is attached. The ceiling only: the model may still be
 *  changed before the message is sent, so its share is applied to the turn. */
export const attachmentCeilingChars = async (): Promise<number> =>
  Math.min((await contextLimit('attachment')).ceilingChars || Infinity, ATTACHMENT_HARD_MAX_CHARS)

/** Messages with each attachment cut to the model's share; the stored conversation keeps the whole. */
export async function withAttachmentLimit<M extends { content: string }>(msgs: M[], contextTokens: number): Promise<M[]> {
  const max = await contextLimitChars('attachment', contextTokens)
  return msgs.map(m => {
    const content = limitAttachments(m.content, max, TRUNCATED_NOTE)
    if (content === m.content) return m
    log.info(`  [context] attachment cut to ${max} chars for this model (message ${m.content.length} → ${content.length})`)
    return { ...m, content }
  })
}
