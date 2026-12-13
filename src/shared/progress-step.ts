/** One entry in the client's activity log, as the server sends it (see server/lib/progress.ts). */

import type { TranslationKey } from './i18n/index.ts'

export type StepKind =
  | 'understand'   // reformulating, building context — before anything is fetched
  | 'read'         // fetching URLs the user pasted
  | 'search'       // web searches, with the queries that were run
  | 'results'      // what a search returned
  | 'reason'       // an LLM step between tool calls
  | 'write'        // final answer pass (thorough writer, synthesis fallback)
  | 'memory'       // save_to_memory tool
  | 'image'        // diffusion generate/edit
  | 'documents'    // reading a collection's documents for the task, k of N
  | 'readFull'     // the model reading N documents in full before it writes (`total`: tokens)
  | 'combine'      // the model reading what N documents said before it writes
  | 'outline'      // exploring: outlining one document (`detail`: its label)
  | 'readPart'     // exploring: reading one part (`detail`: "C2 · 3/9")
  | 'note'         // exploring: notes taken so far (`count`)
  | 'readNotes'    // exploring done: the model reading its notes before it writes (`count`)
  | 'savedNote'    // exploring: notes saved to the library so far (`count`)

export interface ProgressStep {
  kind: StepKind
  /** Every query in the batch. The client shows the first and folds the rest behind "+N more". */
  queries?: string[]
  /** Hostnames, not full URLs — the log has one line to spend. */
  hosts?: string[]
  count?: number
  index?: number
  total?: number
  /** Free-text rider on the line: what a fetched page had to be reduced to (see describeOutcome
   *  in fetch-url.ts). Numbers, not prose — it reaches the user untranslated. */
  detail?: string
  /** Names one of the closed set of sub-states, for the client to translate. Sent alongside the
   *  English `detail` rather than instead of it, so `stepText` below — which feeds PromptStudio's
   *  status line and the server log — needs no catalog of its own. */
  detailKey?: TranslationKey
  /** Progress of the running step rather than a new one: the client updates its row in place. */
  update?: boolean
}
