/** Who owns what: the checks every space and chat route relies on to keep users apart. */
import { describe, test, expect, beforeAll } from 'bun:test'
import { db, users, spaces, chatSessions } from './db.ts'
import { ownsSpace, isCollection, sessionOwnership } from './ownership.ts'

beforeAll(async () => {
  const now = new Date()
  for (const id of ['own-u1', 'own-u2']) {
    await db.insert(users).values({ id, email: `${id}@example.com`, name: null, role: 'user', settings: '{}', tokenVersion: 0, createdAt: now, updatedAt: now })
  }
  await db.insert(spaces).values([
    { id: 'own-s1', name: 's1', userId: 'own-u1', createdAt: now, updatedAt: now },
    { id: 'own-c1', name: 'c1', userId: 'own-u1', kind: 'collection', createdAt: now, updatedAt: now },
  ])
  await db.insert(chatSessions).values({ id: 'own-chat', title: 't', userId: 'own-u1', spaceId: null, createdAt: now, updatedAt: now })
})

describe('ownsSpace', () => {
  test('true only for the owner of an existing space', async () => {
    expect(await ownsSpace('own-s1', 'own-u1')).toBe(true)
    expect(await ownsSpace('own-s1', 'own-u2')).toBe(false)
    expect(await ownsSpace('own-missing', 'own-u1')).toBe(false)
  })
})

describe('isCollection', () => {
  test('tells collections from spaces', async () => {
    expect(await isCollection('own-c1')).toBe(true)
    expect(await isCollection('own-s1')).toBe(false)
    expect(await isCollection('own-missing')).toBe(false)
  })
})

describe('sessionOwnership', () => {
  test('own, someone else\'s, or free', async () => {
    expect(await sessionOwnership('own-chat', 'own-u1')).toBe('own')
    expect(await sessionOwnership('own-chat', 'own-u2')).toBe('other')
    expect(await sessionOwnership('own-new', 'own-u1')).toBe('free')
  })
})
