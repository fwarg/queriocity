/** A monitor's card from "Run now" until the run it started in the background is over. */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { act, fireEvent, render, screen, waitFor, withDom } from '../test-support/render.ts'
import type { Monitor } from '../lib/api.ts'
import { MonitorsView } from './MonitorsView.tsx'

const api = withDom()
const MONITOR: Monitor = { id: 'm1', name: 'News', promptText: 'p', focusMode: 'balanced', intervalMinutes: 1440, keepCount: 3, isGlobal: false, enabled: true, createdAt: 0, running: false, runFailed: false }

/** The view's poll timer, fired by hand instead of waited for. */
const polls = new Map<object, () => void>()
const spies: Array<{ mockRestore: () => void }> = []
beforeEach(() => {
  const { setInterval: realSet, clearInterval: realClear } = globalThis
  spies.push(
    spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      // Testing Library polls with setInterval as well; only the view's own timer is held back.
      if (ms !== 5000) return realSet(fn, ms)
      const id = {}
      polls.set(id, fn)
      return id
    }) as typeof setInterval),
    spyOn(globalThis, 'clearInterval').mockImplementation(((id: object) => { if (!polls.delete(id)) realClear(id as never) }) as typeof clearInterval),
  )
})
afterEach(() => { for (const spy of spies.splice(0)) spy.mockRestore(); polls.clear() })
const poll = () => act(async () => { for (const fn of [...polls.values()]) fn(); await Bun.sleep(5) })

/** Presses the button and waits until the server has taken the run, which is when the view starts polling. */
async function startRun() {
  fireEvent.click(screen.getByRole('button', { name: 'Run now' }))
  await waitFor(() => expect(polls.size).toBe(1))
  return screen.getByRole('button', { name: /^Running/ }) as HTMLButtonElement
}

/** Shows one monitor, whose state on the server the test changes through `server`. */
async function show() {
  const server = { ...MONITOR }
  api.routes = {
    'GET /api/monitors': () => [server],
    'POST /api/monitors/m1/run': () => { server.running = true; return Response.json({ ok: true }, { status: 202 }) },
    'GET /api/monitors/m1/runs': () => [{ id: 'r1', monitorId: 'm1', sessionId: 's1', runAt: Date.now() / 1000 }],
  }
  const opened: string[] = []
  render(<MonitorsView spaces={[]} isAdmin={false} cloudConsent={async () => true} onOpenSession={id => opened.push(id)} />)
  await screen.findByText('News')
  return { server, opened }
}

describe('"Run now"', () => {
  test('shows the run under way, then opens the list with its result', async () => {
    const { server, opened } = await show()
    expect(polls.size).toBe(0)
    expect((await startRun()).disabled).toBe(true)
    await poll()
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull()

    Object.assign(server, { running: false, lastRunAt: Math.floor(Date.now() / 1000) })
    await poll()
    fireEvent.click(await screen.findByRole('button', { name: 'just now' }))
    expect(opened).toEqual(['s1'])
    expect(polls.size).toBe(0)
  })

  test('says that the run failed, and stays quiet once dismissed', async () => {
    const { server } = await show()
    await startRun()
    Object.assign(server, { running: false, runFailed: true })
    await poll()
    await screen.findByText('The latest run failed.')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await act(async () => { fireEvent.focus(window); await Bun.sleep(5) })
    expect(screen.queryByText('The latest run failed.')).toBeNull()
  })

  test('says why a run could not start', async () => {
    await show()
    api.routes['POST /api/monitors/m1/run'] = () => Response.json({ error: 'locked', code: 'monitor_space_locked' }, { status: 409 })
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }))
    await screen.findByText(/space is locked/)
    expect(screen.getByRole('button', { name: 'Run now' })).toBeTruthy()
  })
})
