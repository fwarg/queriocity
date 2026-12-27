/** Renders components and hooks in tests, on happy-dom and Testing Library.
 *
 *  The DOM globals exist only while a file that calls `withDom()` runs: bun runs every test file in one
 *  process, and server libraries take a global `window` to mean they are in a browser. Only what React
 *  and Testing Library look up is installed; `fetch`, `Response` and streams stay Bun's own.
 *
 *  Testing Library is loaded here with the DOM in place, since react-dom and `screen` check for one as
 *  they load. Import it from this module, never directly. */
import { afterAll, afterEach, beforeAll, beforeEach } from 'bun:test'
import { Window } from 'happy-dom'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { ConfirmProvider } from '../components/confirm.tsx'
import { GuideProvider } from '../components/GuideView.tsx'

const win = new Window({ url: 'http://localhost/' })
const DOM_GLOBALS = [
  'document', 'navigator', 'localStorage', 'Node', 'Element', 'HTMLElement', 'HTMLIFrameElement', 'SVGElement',
  'DocumentFragment', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame',
] as const

/** Puts the DOM on `globalThis`; the returned function puts back what was there. */
function installDom(): () => void {
  const values: Record<string, unknown> = { window: win, IS_REACT_ACT_ENVIRONMENT: true }
  for (const name of DOM_GLOBALS) {
    const value = win[name] as unknown
    // Window methods lose their `this` once they are globals; classes must stay as they are.
    values[name] = typeof value === 'function' && /^[a-z]/.test(name) ? value.bind(win) : value
  }
  const saved = Object.keys(values).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  return () => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
}

const uninstall = installDom()
const library = await import('@testing-library/react/pure')
uninstall()
export const { act, fireEvent, renderHook, screen, waitFor, within } = library

const Providers = ({ children }: { children: ReactNode }) => createElement(ConfirmProvider, null, createElement(GuideProvider, null, children))

/** Renders `ui` inside the providers the app puts around every view. */
export const render = (ui: ReactElement) => library.render(ui, { wrapper: Providers })

type Answer = (body: unknown, signal?: AbortSignal | null) => unknown
/** Answers by "METHOD /path": a Response, or a value sent as JSON. */
export type Api = Record<string, Answer>

/** Call at the top of a test file to render in it. Returns the fake API: assign the routes a test needs;
 *  any other request gets a 404. Both the page and the routes are cleared after each test. */
export function withDom(): { routes: Api; calls: string[] } {
  const api = { routes: {} as Api, calls: [] as string[] }
  const realFetch = globalThis.fetch
  let restore = () => {}
  beforeAll(() => { restore = installDom() })
  beforeEach(() => {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const call = `${init?.method ?? 'GET'} ${String(url)}`
      api.calls.push(call)
      const answer = api.routes[call]
      if (!answer) return Response.json({ error: `no route for ${call}` }, { status: 404 })
      const result = await answer(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined, init?.signal)
      return result instanceof Response ? result : Response.json(result ?? {})
    }) as typeof fetch
  })
  afterEach(() => {
    library.cleanup()
    win.localStorage.clear()
    globalThis.fetch = realFetch
    api.routes = {}
    api.calls = []
  })
  afterAll(async () => {
    // React's scheduler may still hold a task, which reads `window` when it runs.
    await Bun.sleep(0)
    restore()
  })
  return api
}

/** A server-sent event stream a test writes to as it goes. */
export function eventStream<T>() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c } })
  return {
    response: new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    send: (event: T) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)),
    end: () => controller.close(),
  }
}
