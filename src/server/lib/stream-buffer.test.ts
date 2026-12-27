import { describe, expect, it } from 'bun:test'
import {
  APPROVAL_TIMEOUT_MS, approvalTimeLeft, appendEvent, awaitApproval, finishRun, getRun,
  lastEventId, settleApproval, startRun, waitForEvents,
} from './stream-buffer.ts'

/** The invariant worth protecting: an egress approval only ever resolves true when the user says
 *  so. Every other way out — timeout, the run ending, a stop — must refuse, because an unresolved
 *  or accidentally-true approval sends the request the guard flagged. */
describe('egress approvals', () => {
  it('resolves true only on an explicit allow', async () => {
    const run = startRun('approve-yes', 'u1')
    const pending = awaitApproval(run, 'a1')
    expect(settleApproval(run, 'a1', true)).toBe(true)
    expect(await pending).toBe(true)
  })

  it('resolves false on decline', async () => {
    const run = startRun('approve-no', 'u1')
    const pending = awaitApproval(run, 'a1')
    settleApproval(run, 'a1', false)
    expect(await pending).toBe(false)
  })

  it('refuses everything still parked when the run ends', async () => {
    const run = startRun('approve-end', 'u1')
    const first = awaitApproval(run, 'a1')
    const second = awaitApproval(run, 'a2')
    finishRun(run)
    expect(await first).toBe(false)
    expect(await second).toBe(false)
    expect(run.approvals.size).toBe(0)
  })

  it('reports nothing settled for an unknown id, so a stale prompt cannot allow anything', () => {
    const run = startRun('approve-unknown', 'u1')
    expect(settleApproval(run, 'never-issued', true)).toBe(false)
  })

  it('ignores a second decision for an id already settled', async () => {
    const run = startRun('approve-twice', 'u1')
    const pending = awaitApproval(run, 'a1')
    settleApproval(run, 'a1', false)
    expect(settleApproval(run, 'a1', true)).toBe(false)
    expect(await pending).toBe(false)
  })

  it('refuses on its own when the user never answers', async () => {
    const run = startRun('approve-timeout', 'u1')
    expect(await awaitApproval(run, 'a1', 30)).toBe(false)
    expect(run.approvals.size).toBe(0)
  })

  it('counts down from the configured timeout and forgets the id once settled', () => {
    const run = startRun('approve-clock', 'u1')
    void awaitApproval(run, 'a1')
    const left = approvalTimeLeft(run, 'a1')
    expect(left).not.toBeNull()
    expect(left!).toBeLessThanOrEqual(APPROVAL_TIMEOUT_MS)
    expect(left!).toBeGreaterThan(0)
    settleApproval(run, 'a1', false)
    expect(approvalTimeLeft(run, 'a1')).toBeNull()
  })
})

/** The cleanup timer is armed per finished run but keyed by session id, and a session gets a new
 *  run on the very next turn. Deleting by id alone therefore evicted whatever held the id when the
 *  timer fired — a live generation — after which resume, stop and approve all report nothing there. */
describe('finished-run cleanup', () => {
  it('evicts the finished run once its TTL passes', async () => {
    const run = startRun('s-ttl-1', 'u1')
    finishRun(run, 5)
    await Bun.sleep(20)
    expect(getRun('s-ttl-1')).toBeUndefined()
  })

  it('does not evict the next run started for the same session', async () => {
    const first = startRun('s-ttl-2', 'u1')
    finishRun(first, 20)
    const second = startRun('s-ttl-2', 'u1')   // same id, still generating
    await Bun.sleep(50)
    expect(getRun('s-ttl-2')).toBe(second)
  })
})

/** The per-map cap is a soft bound: over it, only finished runs may go. Active runs still have
 *  clients that need resume, stop or approval, and evicting them orphans a generation. */
describe('capacity sweep', () => {
  it('never evicts an active run when the map reaches its cap, only finished ones', () => {
    // Bring the map exactly to the cap with all-active runs, then cross it.
    for (let i = 0; i < 200; i++) startRun(`sweep-active-${i}`, 'u1')
    startRun('sweep-active-extra', 'u1')
    expect(getRun('sweep-active-0')).toBeDefined()
    expect(getRun('sweep-active-199')).toBeDefined()

    // Once a run is finished it is eligible, while peers still running are untouched.
    finishRun(getRun('sweep-active-0')!, 24 * 60 * 60 * 1000)
    startRun('sweep-active-next', 'u1')
    expect(getRun('sweep-active-0')).toBeUndefined()
    expect(getRun('sweep-active-1')).toBeDefined()
    expect(getRun('sweep-active-extra')).toBeDefined()
  })
})

/** Long answers produce many text deltas; replay storage must stay bounded without breaking
 *  resumable event ids (the client's `?from=` cursor is an event id, not an array index). */
describe('bounded event buffer', () => {
  it('drops the oldest payloads but keeps ids monotonic and waiters working', async () => {
    const run = startRun('sweep-events', 'u1')
    const payload = (i: number) => String(i).padEnd(100_000, 'x')
    const ids = Array.from({ length: 11 }, (_, i) => appendEvent(run, payload(i + 1)))
    expect(ids).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    // 11 × 100k exceeded the 1M-char cap, so the oldest was dropped.
    expect(run.firstEventId).toBe(2)
    expect(run.events).toHaveLength(10)
    expect(run.events[0].startsWith('2')).toBe(true)
    expect(run.eventChars).toBeLessThanOrEqual(1_000_000)
    expect(lastEventId(run)).toBe(11)

    expect(appendEvent(run, payload(12))).toBe(12)
    expect(run.firstEventId).toBe(3)
    expect(run.events[0].startsWith('3')).toBe(true)
    expect(lastEventId(run)).toBe(12)

    // A client whose cursor predates the retained window is woken, not stuck on an old length.
    await expect(waitForEvents(run, 0, 50)).resolves.toBeUndefined()
  })

  it('keeps the newest even when a single payload exceeds the cap', () => {
    const run = startRun('sweep-events-huge', 'u1')
    expect(appendEvent(run, 'x'.repeat(1_500_000))).toBe(1)
    expect(run.events).toHaveLength(1)
    expect(lastEventId(run)).toBe(1)

    expect(appendEvent(run, 'small')).toBe(2)
    expect(run.firstEventId).toBe(2)
    expect(run.events).toEqual(['small'])
    expect(lastEventId(run)).toBe(2)
  })
})
