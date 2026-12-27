/** How much of a model's context one kind of content may take: a share of whatever model runs, and an
 *  optional ceiling in characters for cost and for how fast a local model reads. */

export const CONTEXT_LIMIT_KINDS = ['rss', 'attachment', 'url'] as const
export type ContextLimitKind = typeof CONTEXT_LIMIT_KINDS[number]

export interface ContextLimit {
  /** Percent of the model's input budget (what the context meter counts as the whole). */
  sharePercent: number
  /** 0 = no ceiling. */
  ceilingChars: number
}

export const MIN_SHARE_PERCENT = 5
export const DEFAULT_SHARE_PERCENT: Record<ContextLimitKind, number> = { rss: 50, attachment: 50, url: 25 }

/** An attachment's most characters whatever the settings: it travels inside a message, which is itself limited. */
export const ATTACHMENT_HARD_MAX_CHARS = 500_000

/** The limit in characters for a model whose input budget is `inputChars`. */
export const limitCharsFor = (inputChars: number, { sharePercent, ceilingChars }: ContextLimit): number =>
  Math.min(Math.floor(inputChars * sharePercent / 100), ceilingChars || Infinity)
