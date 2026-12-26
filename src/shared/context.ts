/** What the model saw of the conversation on one turn, sent to the client after history trimming.
 *
 *  Indices refer to the messages array of that request, which is the client's transcript up to and
 *  including the question. Unpinned messages before `cut` were not seen in full; those before
 *  `lostBefore` were not seen at all. Without compression the two are equal; with it, the range
 *  between them was folded into `summary`. Sizes are in characters; the budget is converted from
 *  CONTEXT_TOKEN_LIMIT with CHARS_PER_TOKEN, so it is only as accurate as that ratio. */
export interface ContextReport {
  /** Everything the model may read this turn; what the parts below leave over is free. */
  budgetChars: number
  systemChars: number
  pinnedChars: number
  historyChars: number
  summaryChars: number
  /** Search results and fetched pages: those injected before the run, plus — in a research turn,
   *  reported again once it ends — what its tools added. */
  searchChars: number
  cut: number
  lostBefore: number
  /** A pinned message had to be shortened because the pins alone did not fit. */
  pinnedTruncated: boolean
  summary?: string
}

/** A user message carrying an attached document, as ChatInput inlines it: `\n\n---\n[name]\n…`.
 *  Such a message is pinned by default — the conversation is usually about the document. */
export const hasAttachment = (content: string) => /\n\n---\n\[/.test(content)

/** How a chat reads its picked collections: excerpts nearest the question, every document
 *  (map-reduce or in full), an agent exploring them, or `auto` — the small model chooses per message. */
export const COLLECTION_MODES = ['auto', 'excerpts', 'whole', 'explore'] as const
export type CollectionMode = typeof COLLECTION_MODES[number]

/** `content` with each attachment (as the composer appends them) cut to `max` characters, `note` marking the cut. */
export function limitAttachments(content: string, max: number, note: string): string {
  const [text, ...attachments] = content.split(/(?=\n\n---\n\[)/)
  return text + attachments.map(a => {
    const bodyAt = a.indexOf('\n', '\n\n---\n['.length) + 1
    return bodyAt && a.length - bodyAt > max ? a.slice(0, bodyAt + max) + note : a
  }).join('')
}

/** A message's own text, and the attachments the composer appended to it (each `\n\n---\n[name]\n…`). */
export function splitAttachments(content: string): { text: string; attachments: string } {
  const at = content.search(/\n\n---\n\[/)
  return at === -1 ? { text: content.trim(), attachments: '' } : { text: content.slice(0, at).trim(), attachments: content.slice(at).trim() }
}
