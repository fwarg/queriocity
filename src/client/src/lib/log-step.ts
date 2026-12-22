import type { TranslationKey } from '@shared/i18n/index.ts'

/** One entry in the activity log, as built by useChat from the server's `status` events.
 *  Timing is client-side: the server sends no durations, so a slow connection shows the
 *  wall-clock the user actually experienced rather than the server's view of it. */
export interface LogStep {
  kind: string
  text: string
  queries?: string[]
  hosts?: string[]
  count?: number
  index?: number
  total?: number
  detail?: string
  /** A key for one of the closed set of sub-states the server names, translated on arrival.
   *  `detail` stays for the free-form text alongside it. */
  detailKey?: TranslationKey
  /** Progress of the running step (k of N) rather than a new one. */
  update?: boolean
  startedAt: number
  endedAt?: number
}
