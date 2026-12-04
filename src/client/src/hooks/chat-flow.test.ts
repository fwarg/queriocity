/** The rules useChat follows about its runs: which one may write to the screen, what leaving one
 *  means, and what asking a question again sends. These are where a failed or abandoned turn used to
 *  strand itself, and none of them needs a browser to check. */

import { describe, test, expect } from 'bun:test'
import type { Message } from '../lib/api.ts'
import { ApiError } from '../lib/api.ts'
import type { TFunction } from '../lib/i18n.tsx'
import type { ChatRun } from './chat-run.ts'
import {
  errorText, failureText, listChat, MAX_BACKGROUND_RUNS, newId, questionIdOf, retryOf, Run, RunBoard, unstoredAttachments,
} from './chat-flow.ts'

const user = (content: string): Message => ({ role: 'user', content })
const assistant = (content: string): Message => ({ role: 'assistant', content })

/** Keys only, enough to tell which line was chosen and that a translated one was chosen at all. */
const t = ((key: string) => ({
  'answer.noResponse': 'no response',
  'answer.requestFailed': 'connection failed',
  'error.image_locked': 'image generation refused here',
})[key] ?? key) as TFunction

/** A run that has been given a chat, as it is once the server's first event has arrived. */
function makeRun(question: string, sessionId: string, stopped: string[] = []): Run {
  const run = new Run({
    sessionId, question, messages: [user(question)], regenerating: false,
    ctrl: new AbortController(), onStop: id => { stopped.push(id) },
  })
  run.chatRun = {} as ChatRun
  return run
}

describe('RunBoard', () => {
  test('only the run on screen may write to it', () => {
    const board = new RunBoard()
    const first = makeRun('q1', 's1')
    board.begin(first)
    const second = makeRun('q2', 's2')
    board.begin(second)
    expect(board.isCurrent(second)).toBe(true)
    expect(board.isCurrent(first)).toBe(false)
  })

  test('leaving a chat does not abort or stop its run', () => {
    const stopped: string[] = []
    const board = new RunBoard()
    const run = makeRun('q1', 's1', stopped)
    board.begin(run)
    expect(board.leave()).toEqual([])
    // The answer is meant to finish: an abort would only start the server's grace countdown and
    // throw away a turn that costs real search and model time.
    expect(run.ctrl.signal.aborted).toBe(false)
    expect(stopped).toEqual([])
    expect(run.left).toBe(true)
    expect(board.current).toBeNull()
    expect(board.inBackground().map(r => r.question)).toEqual(['q1'])
  })

  test('a run the user left writes nothing to the chat that is open', () => {
    const board = new RunBoard()
    const left = makeRun('q1', 's1')
    board.begin(left)
    board.leave()
    const open = makeRun('q2', 's2')
    board.begin(open)
    // Everything the leaving run still does — its loop's last chunks, its `finally`, an animation
    // frame it queued — is refused by the guard the hook wraps around the screen.
    expect(board.isCurrent(left)).toBe(false)
    expect(board.isCurrent(open)).toBe(true)
  })

  test('Stop reaches the open chat, not the one left answering', () => {
    const stopped: string[] = []
    const board = new RunBoard()
    const left = makeRun('q1', 's1', stopped)
    board.begin(left)
    board.leave()
    const open = makeRun('q2', 's2', stopped)
    board.begin(open)
    expect(board.stop(open)).toBe(true)
    expect(stopped).toEqual(['s2'])
    expect(left.ctrl.signal.aborted).toBe(false)
  })

  test('a second question supersedes the run that had the screen, so it is stopped', () => {
    const stopped: string[] = []
    const board = new RunBoard()
    const first = makeRun('q1', 's1', stopped)
    board.begin(first)
    // The same chat, so its stream must not go on answering underneath the new one.
    expect(board.begin(makeRun('q2', 's1', stopped)).map(r => r.question)).toEqual(['q1'])
  })

  test('a run that has finished is not superseded and has nothing to stop', () => {
    const board = new RunBoard()
    const done = makeRun('q1', 's1')
    board.begin(done)
    board.release(done)
    expect(board.begin(makeRun('q2', 's2'))).toEqual([])
    expect(done.stop()).toBe(false)
  })

  test('reopening a chat takes back its run, which is then the only one answering it', () => {
    const board = new RunBoard()
    const run = makeRun('q1', 's1')
    board.begin(run)
    board.leave()
    expect(board.open('s1')).toEqual({ kind: 'running', run, displaced: [] })
    expect(board.inBackground()).toEqual([])
    expect(board.isCurrent(run)).toBe(true)
    expect(run.left).toBe(false)
  })

  test('reopening a running chat leaves the one on screen answering', () => {
    const board = new RunBoard()
    const b = makeRun('b', 'sb')
    board.begin(b)
    board.leave()
    const a = makeRun('a', 'sa')
    board.begin(a)
    expect(board.open('sb')).toMatchObject({ kind: 'running', displaced: [] })
    expect(a.ctrl.signal.aborted).toBe(false)
    expect(a.left).toBe(true)
    expect(board.inBackground()).toEqual([a])
  })

  test('swapping between running chats at the cap stops none of them', () => {
    const board = new RunBoard()
    for (const q of ['a', 'b', 'c']) { board.leave(); board.begin(makeRun(q, `s${q}`)) }
    expect(board.open('sa')).toMatchObject({ kind: 'running', displaced: [] })
    expect(board.inBackground().map(r => r.question)).toEqual(['b', 'c'])
  })

  test('opening the chat already on screen and answering changes nothing', () => {
    const board = new RunBoard()
    const run = makeRun('q1', 's1')
    board.begin(run)
    expect(board.open('s1')).toEqual({ kind: 'onScreen' })
    expect(board.isCurrent(run)).toBe(true)
    expect(run.left).toBe(false)
  })

  test('a chat with nothing running is loaded, and opening it stops nothing', () => {
    const board = new RunBoard()
    const run = makeRun('q1', 's1')
    board.begin(run)
    expect(board.open('other')).toEqual({ kind: 'load' })
    expect(run.ctrl.signal.aborted).toBe(false)
  })

  test('a run whose stream ended is not reopened as if it were still going', () => {
    const board = new RunBoard()
    const run = makeRun('q1', 's1')
    board.begin(run)
    board.leave()
    board.release(run)
    expect(board.open('s1')).toEqual({ kind: 'load' })
  })

  test('a run that failed off screen is there when its chat is opened, once', () => {
    const board = new RunBoard()
    const run = makeRun('q1', 's1')
    board.begin(run)
    board.leave()
    board.release(run)
    board.keepFailed(run)
    expect(board.open('s1')).toEqual({ kind: 'failed', run, displaced: [] })
    board.leave()
    expect(board.open('s1')).toEqual({ kind: 'load' })
  })

  test('a chat left twice does not keep two runs answering it', () => {
    const stopped: string[] = []
    const board = new RunBoard()
    const first = makeRun('q1', 's1', stopped)
    board.begin(first)
    board.leave()
    const second = makeRun('q1 again', 's1', stopped)
    // The hook stops whatever a new run supersedes, which is what keeps the server's one generation
    // per chat from having two answers laid over each other.
    for (const stale of board.begin(second)) stale.stop()
    board.leave()
    expect(stopped).toEqual(['s1'])
    expect(first.stopped).toBe(true)
    expect(board.inBackground().map(r => r.question)).toEqual(['q1 again'])
  })

  test('the oldest chat left answering is stopped once the cap is over', () => {
    const stopped: string[] = []
    const board = new RunBoard()
    const over = ['a', 'b', 'c'].map(q => {
      board.begin(makeRun(q, `s${q}`, stopped))
      return board.leave().map(r => r.question)
    })
    expect(over).toEqual([[], [], ['a']])
    expect(board.inBackground().map(r => r.question)).toEqual(['b', 'c'])
    expect(MAX_BACKGROUND_RUNS).toBe(2)
  })

  test('deleting a chat stops the run answering it, and it is not answering it any more', () => {
    const stopped: string[] = []
    const board = new RunBoard()
    const run = makeRun('q1', 's1', stopped)
    board.begin(run)
    board.leave()
    // Without this the turn is stored when the stream ends and recreates the chat that was just
    // deleted — persistMessage inserts the session row on its way.
    expect(board.forget('s1')).toBe(run)
    expect(board.stop(run)).toBe(true)
    expect(stopped).toEqual(['s1'])
    expect(run.ctrl.signal.aborted).toBe(true)
    expect(board.forget('s1')).toBeUndefined()
    expect(board.inBackground()).toEqual([])
    expect(board.open('s1')).toEqual({ kind: 'load' })
  })

  test('a run stopped while its chat was open is not reopened either', () => {
    const stopped: string[] = []
    const board = new RunBoard()
    const run = makeRun('q1', 's1', stopped)
    board.begin(run)
    expect(board.stop(run)).toBe(true)
    board.leave()
    expect(board.inBackground()).toEqual([])
    expect(board.open('s1')).toEqual({ kind: 'load' })
  })

  test('logging out stops every background run and leaves none behind', () => {
    const stopped: string[] = []
    const board = new RunBoard()
    for (const q of ['a', 'b']) {
      const run = makeRun(q, `s${q}`, stopped)
      board.begin(run)
      board.leave()
    }
    for (const run of board.detachAll()) expect(board.stop(run)).toBe(true)
    expect(stopped).toEqual(['sa', 'sb'])
    expect(board.detachAll()).toEqual([])
    expect(board.open('sa')).toEqual({ kind: 'load' })
  })

  test('a run stopped once is not stopped again', () => {
    const stopped: string[] = []
    const run = makeRun('q1', 's1', stopped)
    expect(run.stop()).toBe(true)
    expect(run.stop()).toBe(false)
    expect(stopped).toEqual(['s1'])
  })
})

describe('retryOf', () => {
  test('drops the last answer and replaces it on the server', () => {
    const retry = retryOf([user('q1'), assistant('a1'), user('q2'), assistant('a2')])
    expect(retry).toMatchObject({ question: 'q2', regenerating: true })
    expect(retry?.history).toEqual([user('q1'), assistant('a1'), user('q2')])
  })

  test('asks again a question whose first attempt failed, as an ordinary turn', () => {
    // The attempt stored nothing, and had nothing of its own to replace: the question goes out as a
    // new turn and the server writes it with its answer.
    const transcript = [user('q1'), assistant('a1'), user('q2')]
    const retry = retryOf(transcript, { regenerating: false })
    expect(retry).toMatchObject({ question: 'q2', regenerating: false })
    expect(retry?.history).toEqual(transcript)
  })

  test('keeps replacing when the attempt that failed was itself a replacement', () => {
    const retry = retryOf([{ ...user('q1'), turnId: 't1' }], { turnId: 't1', regenerating: true })
    expect(retry).toMatchObject({ question: 'q1', regenerating: true })
  })

  test('does not carry a replacement into another question, not even one with the same text', () => {
    const transcript = [{ ...user('q1'), turnId: 't1' }, assistant('a1'), { ...user('q1'), turnId: 't2' }]
    expect(retryOf(transcript, { turnId: 't1', regenerating: true })).toMatchObject({ regenerating: false })
  })

  test('retries the one question of a chat that failed on its first turn', () => {
    expect(retryOf([user('q1')])).toMatchObject({ question: 'q1', regenerating: false })
  })

  test('has nothing to retry on an empty transcript', () => {
    expect(retryOf([])).toBeNull()
    expect(retryOf([assistant('a1')])).toBeNull()
  })
})

describe('questionIdOf', () => {
  test('is the same for every attempt at a question, and the stored id once there is one', () => {
    const asked = { ...user('q'), turnId: 't1' }
    expect(questionIdOf([asked])).toBe('t1')
    const retry = retryOf([asked, assistant('half')])
    expect(questionIdOf(retry!.history)).toBe('t1')
    expect(questionIdOf([{ ...asked, id: 'stored' }])).toBe('stored')
  })

  test('new ids are well-formed and do not repeat', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(newId()).not.toBe(newId())
  })
})

describe('unstoredAttachments', () => {
  const secret = { ...user('summarise this'), attachedFileIds: ['file-secret'] }

  test('a retry of a failed question goes out with what locked it', () => {
    expect(unstoredAttachments(retryOf([secret])!.history)).toEqual(['file-secret'])
  })

  test('so does a different question while the failed one is still in the transcript', () => {
    expect(unstoredAttachments([secret, user('and the weather?')])).toEqual(['file-secret'])
  })

  test('a stored question has already locked its chat', () => {
    expect(unstoredAttachments([{ ...secret, id: 'stored' }, assistant('a'), user('next')])).toEqual([])
  })

  test('a run taken back still has them', () => {
    const board = new RunBoard()
    const run = new Run({ sessionId: 's1', question: 'q', messages: [secret], regenerating: false, ctrl: new AbortController(), onStop: () => {} })
    board.begin(run)
    board.leave()
    const opened = board.open('s1')
    expect(opened.kind === 'running' && unstoredAttachments(opened.run.messages)).toEqual(['file-secret'])
  })
})

describe('listChat', () => {
  const listed = { id: 's1', title: 'Question as asked', spaceId: 'space-a' }

  test('adds a new chat under the space it started in', () => {
    expect(listChat<typeof listed>([], listed, false)).toEqual([listed])
  })

  test('replaces a stand-in title, but never the title of a chat already stored', () => {
    const done = { id: 's1', title: 'Proper title', spaceId: 'space-a' }
    expect(listChat([listed], done, true)[0].title).toBe('Proper title')
    expect(listChat([listed], done, false)[0].title).toBe('Question as asked')
  })

  test('marks a chat its turn locked', () => {
    expect(listChat([listed], { ...listed, chatLocked: true, lockedBy: ['Secret'] }, false)[0]).toMatchObject({ chatLocked: true, lockedBy: ['Secret'] })
  })
})

describe('failureText', () => {
  test('the server\'s reason wins, since it knows what failed', () => {
    expect(failureText(t, 'The model returned no text.', 'connection failed')).toBe('The model returned no text.')
  })

  test('an empty note from the server counts as nothing said', () => {
    // ChatRun.failureNote starts empty, and a status that never arrived leaves it empty: falling
    // through it is what makes a silent failure show a line and a Retry instead of blank space.
    expect(failureText(t, '', 'connection failed')).toBe('connection failed')
    expect(failureText(t, '   ', null)).toBe('no response')
  })

  test('nothing at all still explains itself', () => {
    expect(failureText(t)).toBe('no response')
    expect(failureText(t, null, undefined)).toBe('no response')
  })
})

describe('errorText', () => {
  test('a coded response is shown in the reader\'s language', () => {
    // api.ts now throws an ApiError carrying the server's code; the English string it also carries is
    // only for a client too old to know the code.
    const err = new ApiError('Image generation is unavailable in a locked chat', 'image_locked')
    expect(errorText(t, err)).toBe('image generation refused here')
  })

  test('an uncoded failure shows the client\'s own line, not the status', () => {
    expect(errorText(t, new ApiError('', undefined))).toBe('connection failed')
  })

  test('a dropped connection shows the client\'s line, not the browser\'s', () => {
    expect(errorText(t, new TypeError('Failed to fetch'))).toBe('connection failed')
  })

  test('the server\'s English is kept where a route sends no code', () => {
    expect(errorText(t, new ApiError('Something the server said'))).toBe('Something the server said')
  })
})
