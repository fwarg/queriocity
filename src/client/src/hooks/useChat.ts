import { useState, useRef } from 'react'
import { streamChat, stopChat, fetchRelatedQuestions, refineChatTitle } from '../lib/api.ts'
import { hasAttachment, type ContextReport, type CollectionMode } from '@shared/context.ts'
import type { ActiveRecipe } from '@shared/recipes.ts'
import type { Message } from '../lib/api.ts'
import { useT } from '../lib/i18n.tsx'
import { ChatRun, guardedView, type FocusMode, type RunView } from './chat-run.ts'
import { errorText, failureText, newId, questionIdOf, retryOf, Run, RunBoard, unstoredAttachments } from './chat-flow.ts'
import { useEgressApproval } from './useEgressApproval.ts'
import { useMessageActions } from './useMessageActions.ts'
import { useLiveAnswer } from './useLiveAnswer.ts'


/** What a run reports about its chat. */
export interface ReportedChat {
  sessionId: string
  title: string
  lockedBy?: string[]
  /** The space it started in, not necessarily the one being looked at. */
  spaceId?: string
  /** Still answering, so not stored yet. */
  provisional?: boolean
}

interface UseChatOptions {
  sessionId: string | undefined
  focusMode: FocusMode
  searchCategories?: Array<'news' | 'science' | 'discussions' | 'tech'>
  /** Answer from the user's own notes before the web. */
  notesFirst?: boolean
  includeFileIds?: string[]
  collectionIds?: string[]
  /** How the picked collections are read; auto lets the server choose per message. */
  collectionMode?: CollectionMode
  /** Explore may also search the web. */
  exploreWeb?: boolean
  /** Explore may save notes to the library. */
  exploreNotes?: boolean
  /** The recipe whose chip is in the input; every message carries it. */
  recipe?: ActiveRecipe
  /** One resource read as Explore's or Whole's document, beside any collections. */
  documentIds?: string[]
  includeMemoryIds?: string[]
  spaceId?: string
  /** User setting; when false no related-questions call is made at all. */
  followUpSuggestions?: boolean
  /** An extra model picked for this chat's messages. */
  modelId?: string
  /** The run on screen was stored, or locked its chat. */
  onSessionCreated: (chat: ReportedChat) => void
  /** A chat's title changed after its answer: the small model named it. */
  onSessionTitle?: (id: string, title: string) => void
  /** The same for a chat the user left, which belongs in the lists but not on the screen. */
  onBackgroundSession?: (chat: ReportedChat) => void
}

/** What a chat not stored yet is listed as. */
const provisionalTitle = (run: Run) => run.question.slice(0, 60)

/** Gives the just-sent question its stored id, so it can be pinned without reloading the chat. */
function withStoredId(messages: Message[], id: string | undefined): Message[] {
  const last = messages[messages.length - 1]
  if (!id || !last || last.role !== 'user' || last.id) return messages
  return [...messages.slice(0, -1), { ...last, id }]
}

export function useChat(options: UseChatOptions) {
  const { sessionId, focusMode, followUpSuggestions = true, modelId } = options
  /** A run outlives the render that started it, so what it reports goes to the latest handlers. */
  const handlers = useRef(options)
  handlers.current = options
  const t = useT()
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  /** Why the last run has no answer, shown until the next run; null while there is nothing to explain. */
  const [failure, setFailure] = useState<string | null>(null)
  const live = useLiveAnswer()
  const { setStreaming, setStreamingThinking, setStatus, setAnswerTime, setRelated, setSteps, clearLive } = live
  /** What the model saw of the conversation on the latest turn; null until a turn reports it. */
  const [context, setContext] = useState<ContextReport | null>(null)

  const rafRef = useRef<number>(0)
  /** Which run may write to this screen, and which are answering in chats the user left; see RunBoard. */
  const boardRef = useRef<RunBoard | null>(null)
  const board = (boardRef.current ??= new RunBoard())
  // The open chat's id, from the server's first event, so Stop and egress prompts work even on a
  // brand-new chat whose id the client did not choose. A run the user left is detached from here.
  const liveSessionRef = useRef<string | undefined>(undefined)
  /** The last attempt: what it sent decides what its retry must send. */
  const attemptRef = useRef<{ turnId?: string; regenerating: boolean } | null>(null)
  const { approval, setApproval, decideApproval } = useEgressApproval(liveSessionRef)
  const { togglePin, deleteTurn } = useMessageActions({ messages, setMessages, setContext, setStatus, busy, sessionId, liveSessionRef, t })

  /** What a run sees of the screen. */
  function viewFor(run: Run): Omit<RunView, 'isCurrent'> {
    return {
      t, setStreaming, setStreamingThinking, setStatus, setSteps, setAnswerTime, setApproval, setContext,
      setSession: id => { liveSessionRef.current = id },
      rafRef,
      onSessionCreated: (id, title, lockedBy) => handlers.current.onSessionCreated({ sessionId: id, title, lockedBy, spaceId: run.spaceId }),
    }
  }

  /** Ends a run for good: its stream and the generation behind it — closing the connection alone
   *  would only start the server's grace countdown and let the answer be written anyway. */
  function stopRun(run: Run) {
    // RunBoard.stop takes it off the board as well as stopping it: see its note there.
    if (board.stop(run) && board.isCurrent(run)) setApproval(null)
  }

  /** Stop, as pressed in the chat on screen: it addresses that run and no other. */
  function cancel() {
    if (board.current) stopRun(board.current)
    // Whatever the run was, the prompt is off the user's hands: the server drops it with the turn.
    setApproval(null)
  }

  async function submit(text: string, attachedFileIds?: string[]) {
    const next: Message[] = [...messages, { role: 'user', content: text, turnId: newId(), ...(attachedFileIds?.length && { attachedFileIds }), ...(hasAttachment(text) ? { pinned: true } : {}) }]
    setMessages(next)
    await run(next, text, false)
  }

  /** Re-answers the last question, replacing the previous answer. Uses whichever focus mode
   *  is selected now, so switching mode then retrying is how you "retry differently". Works after
   *  a failed attempt too, where the question is there and its answer never was. */
  async function regenerate() {
    const retry = busy ? null : retryOf(messages, attemptRef.current)
    if (!retry) return
    setMessages(retry.history)
    await run(retry.history, retry.question, retry.regenerating)
  }

  async function run(next: Message[], text: string, regenerating: boolean) {
    const ctrl = new AbortController()
    // A new chat is named here rather than by the server, so its run can be found and stopped at once.
    const sid = sessionId ?? liveSessionRef.current ?? newId()
    const questionId = questionIdOf(next)
    const runObj = new Run({ sessionId: sid, question: text, messages: next, regenerating, spaceId: options.spaceId, ctrl, onStop: stopChat })
    for (const stale of board.begin(runObj)) stopRun(stale)
    const chatRun = new ChatRun(guardedView(viewFor(runObj), () => board.isCurrent(runObj)), text, focusMode)
    runObj.chatRun = chatRun
    attemptRef.current = { turnId: questionId, regenerating }
    liveSessionRef.current = sid
    clearLive()
    setFailure(null)
    live.setRunStartedAt(Date.now())
    setBusy(true)
    setAnswerTime('')
    const { searchCategories, includeFileIds, includeMemoryIds, collectionIds, spaceId, notesFirst, collectionMode, exploreWeb, exploreNotes, recipe, documentIds } = options
    try {
      for await (const chunk of streamChat(next, focusMode, sid, ctrl.signal, spaceId, undefined, searchCategories, includeFileIds, includeMemoryIds, collectionIds, regenerating, notesFirst, modelId, collectionMode, unstoredAttachments(next), exploreWeb, exploreNotes, recipe, documentIds, questionId)) {
        chatRun.handle(chunk)
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') chatRun.aborted = true
      // On the run, not on the screen: a run the user left must not explain its failure in a chat
      // that is showing something else.
      else runObj.failure = errorText(t, err)
    } finally {
      finish(runObj, chatRun)
    }
  }

  /** Stores the answer, or explains its absence, once the stream has ended for whatever reason. */
  function finish(run: Run, chatRun: ChatRun) {
    board.release(run)
    if (run.left) return finishLeftBehind(run, chatRun)
    // Superseded by a newer run: the screen belongs to that one now, and nothing of this run may
    // write to it — least of all the busy flag and the controller the new run has taken over.
    if (!board.isCurrent(run)) return
    cancelAnimationFrame(rafRef.current)
    const answer = chatRun.answer()
    if (answer) setMessages(prev => [...withStoredId(prev, chatRun.storedIds.user), answer])
    setStreaming('')
    setStreamingThinking('')
    chatRun.closeSteps()
    if (!chatRun.produced && !chatRun.aborted) {
      // Whichever reason reached first: the stream throwing, or the server saying the turn ended with
      // nothing. Never empty, so there is always a line for the Retry to sit beside.
      setStatus('')
      setFailure(failureText(t, chatRun.failureReason, run.failure))
    }
    else if (chatRun.aborted && !chatRun.produced) {
      // Withdraw the turn only if this run added it. `submit` appends the user's message and
      // then streams, so a stop before any text leaves a question with no answer — worth
      // removing. `regenerate` re-sends a question that was already in the transcript, and
      // popping there deleted the user's own question along with the answer they cancelled.
      if (!run.regenerating) setMessages(prev => prev.slice(0, -1))
      setStatus('')
    }
    setBusy(false)
    if (chatRun.titlePending && !chatRun.aborted) refineTitle(run.sessionId)
    // Fire-and-forget: chips appear a moment after the answer, or not at all.
    if (followUpSuggestions && chatRun.text.length >= 200 && !chatRun.aborted && chatRun.images.length === 0) {
      fetchRelatedQuestions(run.question, chatRun.text).then(r => { if (board.isCurrent(run)) setRelated(r) }).catch(() => {})
    }
  }

  function refineTitle(id: string) {
    refineChatTitle(id).then(title => { if (title) handlers.current.onSessionTitle?.(id, title) }).catch(() => {})
  }

  /** A run the user left has ended. If it was stored, its chat goes in the list; if not, it is kept, so
   *  that opening the chat shows the question, what went wrong and a Retry. */
  function finishLeftBehind(run: Run, chatRun: ChatRun) {
    // Stopped by a delete or a logout: nothing it did may still turn up.
    if (run.stopped && !run.displaced) return
    const { session } = chatRun
    // A displaced run is cut off before it hears back, but the server stores what it had written.
    const stored = session ? session.stored : run.displaced && chatRun.produced
    if (stored || session?.lockedBy) {
      handlers.current.onBackgroundSession?.({ sessionId: run.sessionId, title: session?.title ?? provisionalTitle(run), lockedBy: session?.lockedBy, spaceId: run.spaceId })
    }
    if (stored) {
      if (chatRun.titlePending) refineTitle(run.sessionId)
      return
    }
    run.failure = failureText(t, chatRun.failureReason, run.displaced ? t('answer.displaced') : run.failure)
    board.keepFailed(run)
  }

  function stopDisplaced(runs: Run[]) {
    for (const run of runs) {
      run.displaced = true
      stopRun(run)
    }
  }

  /** The user opens a chat. False when this tab holds nothing of it, and its transcript is to be loaded. */
  function openChat(id: string): boolean {
    const opened = leaveScreen(() => board.open(id))
    if (opened.kind === 'onScreen') return true
    if (opened.kind === 'load') { reset(); return false }
    stopDisplaced(opened.displaced)
    const { run } = opened
    const { chatRun } = run
    clearLive()
    setAnswerTime('')
    attemptRef.current = { turnId: questionIdOf(run.messages), regenerating: run.regenerating }
    liveSessionRef.current = id
    setContext(chatRun.context ?? null)
    setSteps(chatRun.logSteps)
    if (opened.kind === 'failed') {
      const partial = chatRun.answer()
      setMessages(partial ? [...run.messages, partial] : run.messages)
      setFailure(run.failure)
      setBusy(false)
      setApproval(null)
      return true
    }
    setMessages(run.messages)
    setBusy(true)
    setFailure(null)
    setStreaming(chatRun.text)
    setStreamingThinking(chatRun.thinking)
    setStatus(chatRun.lastStatus)
    // One whose time has run out was refused by the server already.
    setApproval(chatRun.approval && chatRun.approval.expiresAt > Date.now() ? chatRun.approval : null)
    live.setRunStartedAt(run.startedAt)
    return true
  }

  /** Runs `leave`, and lists the chat it takes off the screen if that goes on answering: a new chat is
   *  not stored until its answer is, and could not be found again meanwhile. */
  function leaveScreen<T>(leave: () => T): T {
    const run = board.current
    const result = leave()
    if (run?.left) handlers.current.onBackgroundSession?.({ sessionId: run.sessionId, title: provisionalTitle(run), spaceId: run.spaceId, provisional: true })
    return result
  }

  /** Clears the screen for another chat. The run on it is not stopped: its stream goes on being read,
   *  so the server finishes and stores the answer. Closing the tab is different: the connection goes
   *  with it and the server's grace period applies. */
  function reset() {
    stopDisplaced(leaveScreen(() => board.leave()))
    cancelAnimationFrame(rafRef.current)
    liveSessionRef.current = undefined
    attemptRef.current = null
    setContext(null)
    setMessages([])
    clearLive()
    setAnswerTime('')
    setFailure(null)
    setBusy(false)
    setApproval(null)
  }

  /** Stops and forgets what this tab holds for a chat being deleted. True when the chat may not exist
   *  on the server: its only run never got as far as being stored. */
  function forgetChat(id: string): boolean {
    const run = board.forget(id)
    if (!run) return false
    if (!run.finished) stopRun(run)
    return !run.chatRun.session?.stored
  }

  /** Logging out: no run may outlive the user it answers for. Settles when the server knows. */
  async function stopAllRuns(): Promise<void> {
    const all = board.detachAll()
    for (const run of all) stopRun(run)
    // Best effort: an unreachable server must not keep the user logged in.
    await Promise.race([Promise.all(all.map(run => run.stopping)), new Promise(r => setTimeout(r, 2000))])
  }

  const { streaming, streamingThinking, status, answerTime, related, steps, runStartedAt } = live
  /** A question on screen that has no answer of its own, or an answer to ask again. */
  const canRetry = !busy && retryOf(messages) !== null
  return { messages, setMessages, context, setContext, togglePin, deleteTurn, streaming, streamingThinking, status, setStatus, answerTime, failure, busy, submit, regenerate, cancel, reset, openChat, forgetChat, stopAllRuns, related, setRelated, steps, runStartedAt, approval, decideApproval, canRetry }
}
