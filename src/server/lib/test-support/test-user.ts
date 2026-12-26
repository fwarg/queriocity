/** Signed-in users for route tests. Import after test-env.ts, which the modules below need at load. */
import type { Hono } from 'hono'
import { db, users } from '../db.ts'
import { signToken, AUTH_COOKIE } from '../auth.ts'

/** Stores a user and returns the cookie that signs them in. */
export async function seedUser(id: string, role: 'user' | 'admin' = 'user'): Promise<string> {
  const now = new Date()
  const email = `${id}@example.com`
  await db.insert(users).values({ id, email, name: null, role, settings: '{}', tokenVersion: 0, createdAt: now, updatedAt: now })
  return `${AUTH_COOKIE}=${await signToken({ userId: id, email, role, tokenVersion: 0 })}`
}

export type Send = (method: string, path: string, body?: unknown) => Promise<Response>

/** Sends requests to `app` as the user behind `cookie`. */
export const sendAs = (app: Hono, cookie: string): Send => async (method, path, body) =>
  app.request(path, {
    method,
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })

/** The events of a finished SSE response. */
export async function sseEvents(res: Response): Promise<Array<Record<string, unknown>>> {
  return (await res.text()).split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)))
}
