/** Session tokens and the checks around them: what a cookie must prove, and what it cannot claim. */
import { describe, test, expect, beforeAll } from 'bun:test'
import { Hono } from 'hono'
import { SignJWT, UnsecuredJWT } from 'jose'

import { eq } from 'drizzle-orm'
import { signToken, verifyToken, validatePassword, hashPassword, verifyPassword, AUTH_COOKIE } from './auth.ts'
import { db, users } from './db.ts'
import { authMiddleware, adminMiddleware, type AppEnv } from '../middleware/auth.ts'

const key = new TextEncoder().encode(process.env.JWT_SECRET)
const base = { userId: 'auth-u1', email: 'a@example.com', role: 'user' as const, tokenVersion: 3 }

describe('signToken / verifyToken', () => {
  test('a signed token reads back as the same user', async () => {
    expect(await verifyToken(await signToken(base))).toEqual(base)
  })
  test('a changed payload or signature is refused', async () => {
    const [h, p, s] = (await signToken(base)).split('.')
    const forged = Buffer.from(JSON.stringify({ sub: 'auth-u1', role: 'admin', tv: 3 })).toString('base64url')
    await expect(verifyToken(`${h}.${forged}.${s}`)).rejects.toThrow()
    await expect(verifyToken(`${h}.${p}.${s.slice(0, -2)}AA`)).rejects.toThrow()
  })
  test('a token signed with another key is refused', async () => {
    const other = await new SignJWT({ tv: 3 }).setProtectedHeader({ alg: 'HS256' }).setSubject('auth-u1').sign(new TextEncoder().encode('another-secret-another-secret-xx'))
    await expect(verifyToken(other)).rejects.toThrow()
  })
  test('an unsigned (alg none) token is refused', async () => {
    await expect(verifyToken(new UnsecuredJWT({ tv: 3 }).setSubject('auth-u1').encode())).rejects.toThrow()
  })
  test('an expired token is refused', async () => {
    const old = await new SignJWT({ tv: 3 }).setProtectedHeader({ alg: 'HS256' }).setSubject('auth-u1').setExpirationTime(Math.floor(Date.now() / 1000) - 10).sign(key)
    await expect(verifyToken(old)).rejects.toThrow()
  })
  test('a token without a subject is refused', async () => {
    await expect(verifyToken(await new SignJWT({ tv: 3 }).setProtectedHeader({ alg: 'HS256' }).sign(key))).rejects.toThrow('Missing sub')
  })
  test('a token from before versioning counts as version 0', async () => {
    const legacy = await new SignJWT({ email: 'a@example.com', role: 'user' }).setProtectedHeader({ alg: 'HS256' }).setSubject('auth-u1').sign(key)
    expect((await verifyToken(legacy)).tokenVersion).toBe(0)
  })
})

describe('passwords', () => {
  test('each complexity rule is enforced', () => {
    expect(validatePassword('Aa1!aaa')).toMatch(/8 characters/)
    expect(validatePassword('aa1!aaaa')).toMatch(/uppercase/)
    expect(validatePassword('AA1!AAAA')).toMatch(/lowercase/)
    expect(validatePassword('Aaa!aaaa')).toMatch(/digit/)
    expect(validatePassword('Aaa1aaaa')).toMatch(/special/)
    expect(validatePassword('Aaa1!aaa')).toBeNull()
  })
  test('a hash verifies its own password only', async () => {
    const hash = await hashPassword('Aaa1!aaa')
    expect(hash).not.toContain('Aaa1!aaa')
    expect(await verifyPassword('Aaa1!aaa', hash)).toBe(true)
    expect(await verifyPassword('Aaa1!aab', hash)).toBe(false)
  })
})

describe('authMiddleware', () => {
  const app = new Hono<AppEnv>()
    .get('/me', authMiddleware, c => c.json({ id: c.get('userId'), role: c.get('userRole') }))
    .get('/admin', authMiddleware, adminMiddleware, c => c.text('ok'))
  const call = (path: string, token?: string) => app.request(path, token ? { headers: { Cookie: `${AUTH_COOKIE}=${token}` } } : {})

  beforeAll(async () => {
    const now = new Date()
    await db.insert(users).values({ id: 'auth-u1', email: 'a@example.com', name: null, role: 'user', settings: '{}', tokenVersion: 3, createdAt: now, updatedAt: now })
  })

  test('no cookie or a bad one is 401', async () => {
    expect((await call('/me')).status).toBe(401)
    expect((await call('/me', 'not.a.token')).status).toBe(401)
  })
  test('a valid cookie identifies the user', async () => {
    expect(await (await call('/me', await signToken(base))).json()).toEqual({ id: 'auth-u1', role: 'user' })
  })
  test('the role comes from the database, not the token', async () => {
    const claimsAdmin = await signToken({ ...base, role: 'admin' })
    expect(await (await call('/me', claimsAdmin)).json()).toEqual({ id: 'auth-u1', role: 'user' })
    expect((await call('/admin', claimsAdmin)).status).toBe(403)
  })
  test('a bumped token version revokes older cookies', async () => {
    const cookie = await signToken(base)
    await db.update(users).set({ tokenVersion: 4 }).where(eq(users.id, 'auth-u1'))
    expect((await call('/me', cookie)).status).toBe(401)
    expect((await call('/me', await signToken({ ...base, tokenVersion: 4 }))).status).toBe(200)
  })
  test('a deleted user is 401', async () => {
    const cookie = await signToken({ ...base, userId: 'auth-gone' })
    expect((await call('/me', cookie)).status).toBe(401)
  })
})
