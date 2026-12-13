/** Structured progress steps for the client's activity log.
 *
 *  Two shapes share the `status` event. A bare `{ text }` is the transient one-line message it
 *  has always been (errors, flash's "Thinking…"); adding `step` marks it as an entry in the log
 *  the client builds and collapses once the answer starts. `text` is still filled in either way,
 *  so consumers that only read it — PromptStudio — are unaffected.
 *
 *  Durations are deliberately not sent: the client times the gap between steps itself, which
 *  keeps the wall-clock honest across a slow connection and needs no extra events. */

import type { ProgressStep } from '../../shared/progress-step.ts'
import type { ChatEvent } from '../../shared/chat-events.ts'

export type { StepKind, ProgressStep } from '../../shared/progress-step.ts'

/** The one-line prose form, kept identical to what the status line showed before the log existed. */
export function stepText(step: ProgressStep): string {
  switch (step.kind) {
    case 'understand': return 'Understanding your question…'
    case 'read':       return `Reading: ${step.hosts?.join(', ') ?? ''}${step.detail ? ` — ${step.detail}` : ''}`
    case 'search':     return `Searching: ${(step.queries ?? []).map(q => `"${q}"`).join(', ')}`
    case 'results':    return `Found ${step.count ?? 0} result${step.count === 1 ? '' : 's'}`
    case 'reason':     return step.total ? `Thinking (step ${step.index} of ${step.total})…` : 'Thinking…'
    case 'write':      return step.detail ?? 'Writing answer…'
    case 'memory':     return 'Saving to memory…'
    case 'image':      return step.detail ?? 'Generating image…'
    case 'documents':  return `Reading documents (${step.index ?? 0} of ${step.total ?? 0})…`
    case 'readFull':   return `Reading ${step.count ?? 0} documents in full (~${step.total ?? 0} tokens)…`
    case 'combine':    return `Reading what the ${step.count ?? 0} documents said…`
    case 'outline':    return `Outlining ${step.detail ?? ''}`
    case 'readPart':   return `Reading ${step.detail ?? ''}`
    case 'note':       return `Noted (${step.count ?? 0})`
    case 'readNotes':  return `Reading the notes (${step.count ?? 0})…`
    case 'savedNote':  return `Saved to the library (${step.count ?? 0})`
  }
}

/** SSE payload for one step. */
export function stepEvent(step: ProgressStep): string {
  const event: ChatEvent = { type: 'status', text: stepText(step), step }
  return JSON.stringify(event)
}
