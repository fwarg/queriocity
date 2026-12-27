/** Changing a password ends every other session; personal memories stay with their user. */
import '../lib/test-support/test-env.ts'

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, authCredentials, chatSessions, messages, EMBED_DIMS } from '../lib/db.ts'
import { usersRouter } from './users.ts'
import { AUTH_COOKIE, hashPassword, verifyPassword } from '../lib/auth.ts'
import { seedUser, sendAs, sseEvents, type Send } from '../lib/test-support/test-user.ts'
import { startFakeEmbeddings } from '../lib/test-support/fake-embeddings.ts'
import { startFakeOpenAI } from '../lib/test-support/fake-openai.ts'
import { envOverride } from '../lib/test-support/env-override.ts'

const app = new Hono().route('/users', usersRouter)
let owner: Send, other: Send
let embedServer: ReturnType<typeof startFakeEmbeddings>
let restoreEnv: () => void

beforeAll(async () => {
  embedServer = startFakeEmbeddings(EMBED_DIMS)
  restoreEnv = envOverride({ EMBED_BASE_URL: embedServer.baseURL, EMBED_API_KEY: 'test', EMBED_MODEL: 'fake-embed' })
  owner = sendAs(app, await seedUser('usr-owner'))
  other = sendAs(app, await seedUser('usr-other'))
})
afterAll(() => { embedServer.stop(); restoreEnv() })

describe('changing the password', () => {
  const OLD = 'Old-pass1', NEW = 'New-pass1'
  const hash = async () => (await db.select().from(authCredentials).where(eq(authCredentials.userId, 'usr-owner')).get())!
  const change = (currentPassword: string, newPassword: string) => owner('POST', '/users/password', { currentPassword, newPassword })

  test('needs credentials, the current password and a strong new one', async () => {
    expect((await (await change(OLD, NEW)).json()).code).toBe('no_credentials')
    await db.insert(authCredentials).values({ userId: 'usr-owner', email: 'usr-owner@example.com', passwordHash: await hashPassword(OLD), mustChangePassword: true })
    // While the temporary password is set, only the password route is usable.
    const blocked = await owner('GET', '/users/settings')
    expect(blocked.status).toBe(403)
    expect((await blocked.json()).code).toBe('password_change_required')
    expect((await change(OLD, 'weak')).status).toBe(400)
    const wrong = await change('Not-it-1', NEW)
    expect(wrong.status).toBe(401)
    expect((await wrong.json()).code).toBe('wrong_password')
    expect(await verifyPassword(OLD, (await hash()).passwordHash)).toBe(true)
  })

  test('ends the old session and signs this one in again', async () => {
    const res = await change(OLD, NEW)
    expect(res.status).toBe(200)
    const cred = await hash()
    expect(await verifyPassword(NEW, cred.passwordHash)).toBe(true)
    expect(cred.mustChangePassword).toBe(false)
    expect((await owner('GET', '/users/settings')).status).toBe(401)
    const cookie = res.headers.get('set-cookie')!.split(';')[0]
    expect(cookie).toStartWith(`${AUTH_COOKIE}=`)
    owner = sendAs(app, cookie)
    expect((await owner('GET', '/users/settings')).status).toBe(200)
  })
})

describe('personal memories', () => {
  const list = async (send: Send) => ((await (await send('GET', '/users/memories')).json()).memories as Array<{ id: string; content: string; alwaysKeep: boolean }>)

  test('are listed, edited and deleted by their user only', async () => {
    const res = await owner('POST', '/users/memories', { content: 'Lives in Borås' })
    expect(res.status).toBe(201)
    const { id } = await res.json()
    expect(await list(other)).toEqual([])
    expect((await other('PATCH', `/users/memories/${id}`, { content: 'Lives elsewhere' })).status).toBe(404)
    expect((await other('DELETE', `/users/memories/${id}`)).status).toBe(404)

    expect((await owner('PATCH', `/users/memories/${id}`, {})).status).toBe(400)
    expect((await owner('PATCH', `/users/memories/${id}`, { alwaysKeep: true })).status).toBe(200)
    expect(await list(owner)).toMatchObject([{ id, content: 'Lives in Borås', alwaysKeep: true }])
    expect((await owner('DELETE', `/users/memories/${id}`)).status).toBe(200)
    expect(await list(owner)).toEqual([])
  })

  test('are suggested from the user\'s own unlocked chats, and not saved', async () => {
    const now = new Date()
    const chat = async (id: string, userId: string, content: string, locked = false) => {
      await db.insert(chatSessions).values({ id, title: id, userId, locked, createdAt: now, updatedAt: now })
      await db.insert(messages).values({ id: `${id}-m`, sessionId: id, role: 'user', content, createdAt: now })
    }
    await chat('usr-c1', 'usr-owner', 'an ordinary question')
    await chat('usr-c2', 'usr-owner', 'a confidential question', true)
    await chat('usr-c3', 'usr-other', 'a question of somebody else')
    const model = startFakeOpenAI([{ text: ['NONE'] }])
    const restore = envOverride({ CHAT_BASE_URL: model.baseURL, CHAT_API_KEY: 'test', CHAT_MODEL: 'fake', SMALL_BASE_URL: model.baseURL, SMALL_MODEL: 'fake' })
    try {
      const events = await sseEvents(await owner('POST', '/users/memories/suggest'))
      expect(events.at(-1)).toMatchObject({ done: true, suggestions: [] })
      const sent = JSON.stringify(model.requests)
      expect(sent).toContain('an ordinary question')
      expect(sent).not.toContain('confidential question')
      expect(sent).not.toContain('somebody else')
      expect(await list(owner)).toEqual([])
    } finally {
      restore(); model.stop()
    }
  })
})
