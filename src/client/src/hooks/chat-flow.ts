/** The rules useChat applies to its runs, kept out of the hook so they can be tested: no React
 *  renderer is installed, so what a run does to a screen can only be checked by driving it here. */

import type { Message } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import type { TFunction } from '../lib/i18n.tsx'
import type { ChatRun } from './chat-run.ts'

/** How many chats may keep answering after the user has left them.
 *
 *  Each one holds an open connection, and a browser allows about six per host over HTTP/1.1 — the
 *  rest of the app's calls (sidebar, files, meters) need the others. Past the cap the oldest is
 *  stopped, which is what leaving a chat did to every one of them until now. */
export const MAX_BACKGROUND_RUNS = 2

/** What asking the last question again sends. */
export interface Retry {
  /** The transcript to keep, ending with the question. */
  history: Message[]
  question: string
  /** An answer is being replaced, so the server must not serve it again from its cache. Which stored
   *  answer that is, it decides from the question's id. */
  regenerating: boolean
}

/** The last turn with its answer dropped; null when the transcript has no question to ask again.
 *  `failed` is the attempt that left the question without an answer, if one did. */
export function retryOf(messages: Message[], failed: { turnId?: string; regenerating: boolean } | null = null): Retry | null {
  const lastUser = messages.findLastIndex(m => m.role === 'user')
  if (lastUser === -1) return null
  const asked = messages[lastUser]
  const lastAnswer = messages.findLastIndex(m => m.role === 'assistant')
  if (lastAnswer > lastUser) return { history: messages.slice(0, lastAnswer), question: asked.content, regenerating: true }
  const wasReplacing = !!failed?.regenerating && failed.turnId === questionIdOf(messages)
  return { history: messages, question: asked.content, regenerating: wasReplacing }
}

/** The identity of the transcript's last question: the same on every attempt at it. */
export function questionIdOf(messages: Message[]): string | undefined {
  const asked = messages.findLast(m => m.role === 'user')
  return asked?.id ?? asked?.turnId
}

/** The attachments of every question the server has not stored.
 *
 *  They are what locks a turn (`turnLock` in routes/chat.ts). A stored question left its lock on the
 *  chat; an unstored one did not, yet its text, confidential or not, goes out with every later message. */
export function unstoredAttachments(messages: Message[]): string[] {
  return [...new Set(messages.flatMap(m => m.id ? [] : m.attachedFileIds ?? []))]
}

/** An id for something this tab creates. `crypto.randomUUID` is missing on plain http. */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('')
}

interface ListedChat { id: string; title: string; spaceId: string | null; chatLocked?: boolean | number; lockedBy?: string[] }

/** The chat list with a chat a run reported: added when new, otherwise only its lock updated, and its
 *  title when the listed one was a stand-in for a chat not stored yet. */
export function listChat<T extends ListedChat>(list: T[], chat: ListedChat, replaceTitle: boolean): T[] {
  if (!list.some(c => c.id === chat.id)) return [chat as T, ...list]
  const lock = chat.lockedBy ? { chatLocked: true, lockedBy: chat.lockedBy } : {}
  return list.map(c => c.id === chat.id ? { ...c, ...lock, ...(replaceTitle && { title: chat.title }) } : c)
}

/** Why a chat stream ended badly, in the reader's language: the server's stable code when the response
 *  carried one, the server's English where a route still sends only that, and the client's own line
 *  when there was nothing worth reading — which is what a dropped connection leaves. */
export function errorText(t: TFunction, err: unknown): string {
  // Asked twice on purpose: errorMessage gives the browser's own network message and anything that is
  // not an Error the fallback, but an ApiError with neither code nor text — what an uncoded 500 now
  // arrives as — comes back from it empty, and must not be shown as such.
  const why = errorMessage(t, err, t('answer.requestFailed'))
  return nonEmpty(why) ?? t('answer.requestFailed')
}

/** Why a run has no answer, from whatever it left behind: the reason the server gave at the end of
 *  the turn, else the error that ended the stream, else a line of the client's own.
 *
 *  Empty counts as nothing said. A run can end with neither — the model returned nothing and said no
 *  more about it than that — and the screen then needs something to show beside the Retry, or the
 *  failure looks like a blank rather than an answer that did not come. */
export function failureText(t: TFunction, serverNote?: string | null, error?: string | null): string {
  return nonEmpty(serverNote) ?? nonEmpty(error) ?? t('answer.noResponse')
}

function nonEmpty(text: string | null | undefined): string | null {
  return text && text.trim() ? text : null
}

/** One answer attempt, on screen or finishing off it.
 *
 *  Everything the screen needs in order to take the run back after the user leaves and returns
 *  travels with the run, because the screen moves on and the run does not. */
export class Run {
  readonly startedAt = Date.now()
  /** The user has left its chat: writes to the screen are refused, the stream is not. */
  left = false
  /** The user pressed Stop, or the cap, a delete or a logout ended it. */
  stopped = false
  /** Ended by the cap rather than by anything the user did to this chat. */
  displaced = false
  /** Its stream has ended, so nobody has to stop it any more. */
  finished = false
  /** Settles when the server has been told to stop. */
  stopping: Promise<unknown> = Promise.resolve()
  /** Set straight after construction: a run is built before its view exists. */
  chatRun!: ChatRun
  /** Why the run failed, if an error ended it. Kept here so a run off screen never reaches the
   *  state of the chat that is showing. */
  failure: string | null = null

  constructor(readonly init: {
    /** Known from the start, so a run can be stopped or found before the server has answered. */
    sessionId: string
    question: string
    /** The transcript as the screen showed it, question included: restored when the run comes back. */
    messages: Message[]
    regenerating: boolean
    spaceId?: string
    ctrl: AbortController
    /** Ends the generation server-side; the abort alone only starts the grace countdown. */
    onStop: (sessionId: string) => unknown
  }) {}

  get sessionId(): string { return this.init.sessionId }
  get question(): string { return this.init.question }
  get messages(): Message[] { return this.init.messages }
  get regenerating(): boolean { return this.init.regenerating }
  get spaceId(): string | undefined { return this.init.spaceId }
  get ctrl(): AbortController { return this.init.ctrl }

  /** Stops this run for good: the model as well as the connection. Aborting is not enough — a closed
   *  connection leaves the generation running for its grace period (stream-buffer.ts).
   *  False when the run is already over. */
  stop(): boolean {
    if (this.stopped || this.finished) return false
    this.stopped = true
    this.init.ctrl.abort()
    this.stopping = Promise.resolve(this.init.onStop(this.sessionId))
    return true
  }
}

/** What opening a chat means, given the runs of this tab. `displaced` are runs over the cap, to stop. */
export type Opened =
  /** It is the chat on screen, still answering: there is nothing to do. */
  | { kind: 'onScreen' }
  /** Its run takes the screen back. */
  | { kind: 'running'; run: Run; displaced: Run[] }
  /** Its run ended off screen without an answer; the question exists nowhere else. */
  | { kind: 'failed'; run: Run; displaced: Run[] }
  /** Nothing of it is here: load the stored transcript. */
  | { kind: 'load' }

/** Which run owns the screen, and which ones are still answering off it. */
export class RunBoard {
  private background = new Map<string, Run>()
  private failed = new Map<string, Run>()
  current: Run | null = null

  isCurrent(run: Run): boolean {
    return this.current === run
  }

  /** The runs finishing quietly, the chat left earliest first — which is the order a Map keeps, and
   *  the order the cap gives up on. */
  inBackground(): Run[] {
    return [...this.background.values()]
  }

  /** A run takes the screen. Runs that would answer underneath it are returned for the caller to stop:
   *  the one that had the screen, and any in the same chat — the server keeps one generation per chat. */
  begin(run: Run): Run[] {
    const same = this.background.get(run.sessionId)
    this.background.delete(run.sessionId)
    this.failed.delete(run.sessionId)
    const supersede = [this.current, same].filter((r): r is Run => !!r && r !== run && !r.finished)
    this.current = run
    return supersede
  }

  /** Stops a run and takes it out of the background. False when it was already over. */
  stop(run: Run): boolean {
    const wasRunning = run.stop()
    this.release(run)
    return wasRunning
  }

  /** The user has left the chat on screen. A run still answering goes on off screen, so the server
   *  finishes and stores the turn. Returns the runs over the cap, to stop. */
  leave(): Run[] {
    const run = this.current
    this.current = null
    if (!run || run.finished || run.stopped) return []
    run.left = true
    this.background.set(run.sessionId, run)
    // Earliest left first: it has had the most time to finish.
    const over = this.inBackground().slice(0, Math.max(0, this.background.size - MAX_BACKGROUND_RUNS))
    for (const r of over) this.background.delete(r.sessionId)
    return over
  }

  /** The user opens a chat. One that is still answering, or that failed off screen, is taken back
   *  rather than loaded: its question is stored only with its answer. */
  open(sessionId: string): Opened {
    if (this.current?.sessionId === sessionId && !this.current.finished && !this.current.stopped) return { kind: 'onScreen' }
    const running = this.background.get(sessionId)
    const run = running ?? this.failed.get(sessionId)
    if (!run) return { kind: 'load' }
    // Out of the background before the chat on screen goes in, so it does not count against the cap.
    this.background.delete(sessionId)
    this.failed.delete(sessionId)
    const displaced = this.leave()
    run.left = false
    this.current = run
    return { kind: running ? 'running' : 'failed', run, displaced }
  }

  /** Keeps a run that ended off screen without an answer, for when its chat is opened. */
  keepFailed(run: Run): void {
    this.failed.set(run.sessionId, run)
  }

  /** Whatever this tab holds for a chat that is being deleted, running or failed; forgotten by this. */
  forget(sessionId: string): Run | undefined {
    const run = this.current?.sessionId === sessionId ? this.current : this.background.get(sessionId) ?? this.failed.get(sessionId)
    this.background.delete(sessionId)
    this.failed.delete(sessionId)
    return run
  }

  /** The run's stream has ended: there is nothing left to stop. */
  release(run: Run): void {
    run.finished = true
    if (this.background.get(run.sessionId) === run) this.background.delete(run.sessionId)
  }

  /** Lets go of every run, so a logout can stop them all and leave nothing for the next user. */
  detachAll(): Run[] {
    const all = [...(this.current ? [this.current] : []), ...this.background.values()]
    this.current = null
    this.background.clear()
    this.failed.clear()
    return all
  }
}
