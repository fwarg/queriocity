/** The events of a chat turn's SSE stream, as POST /chat and its resume send them.
 *
 *  One union for both sides: the server writes only these (`TurnSink.emit`, `writeEvent`) and the
 *  client reads them by `type`, so renaming a field fails to compile on both ends instead of
 *  reaching the screen as `undefined`. Order and meaning are pinned by routes/chat-modes.test.ts. */

import type { TranslationKey } from './i18n/index.ts'
import type { ContextReport, CollectionMode } from './context.ts'
import type { AnswerModel, ModelFallbackReason } from './llm-catalogue.ts'
import type { ProgressStep } from './progress-step.ts'

/** A web result as cited: index N-1 is the source cited as [N]. */
export interface WireSource { title: string; url: string; content?: string }

/** A library resource as cited; `label` ("F1", "C2") is the token the answer cites it by. */
export interface WireFileSource { title: string; url: string; label: string }

/** The end of a turn. Ids are present only when the exchange was stored. */
export interface DoneEvent {
  type: 'done'
  sessionId: string
  elapsedMs: number
  title?: string
  userMessageId?: string
  assistantMessageId?: string
  /** A better title is being written and will follow. */
  titlePending?: boolean
  /** The model again, now with the hosting provider its calls reported. */
  model?: AnswerModel
  chatLocked?: boolean
  lockedBy?: string[]
}

export type ChatEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'ping' }
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'image'; url: string; alt: string }
  /** A transient status line, or with `step` an entry in the activity log. `text` is the English
   *  for a client that does not know `statusKey`. */
  | { type: 'status'; text: string; statusKey?: TranslationKey; step?: ProgressStep }
  | { type: 'answer_failed'; text: string; statusKey?: TranslationKey }
  | { type: 'sources'; sources: WireSource[] }
  | { type: 'file_sources'; sources: WireFileSource[] }
  | { type: 'saved_notes'; notes: Array<{ id: string; title: string }> }
  | { type: 'search_warning'; engines: Array<{ engine: string; reason: string }> }
  | ({ type: 'model' } & AnswerModel)
  | { type: 'model_notice'; reason: ModelFallbackReason; message: string }
  | { type: 'model_error'; provider: string; message: string }
  | { type: 'coverage'; documents: number; mode: 'full' | 'extract'; trimmed: boolean; irrelevant?: number }
  | { type: 'collection_mode'; mode: Exclude<CollectionMode, 'auto'>; reason: string }
  | { type: 'exploration'; steps: number; notes: number; endedEarly: boolean }
  | { type: 'confidential_excluded'; count: number }
  | { type: 'approval'; id: string; kind: 'fetch' | 'search'; target: string; reasons: string[]; timeoutMs: number }
  | { type: 'approval_time'; id: string; timeoutMs: number }
  | { type: 'approval_closed'; id: string; allowed: boolean }
  | ({ type: 'context' } & ContextReport)
  | DoneEvent

export type ChatEventType = ChatEvent['type']
