/** What marks content confidential, and what a turn reading it is locked by. */
import { describe, expect, test, beforeAll } from 'bun:test'
import { db, users, spaces, spaceFiles, uploadedFiles, sqlite } from '../db.ts'
import { confidentialSql, withoutConfidential, readsConfidential, parseLockedBy, trackLeftOut, trackingLeftOut, noteLeftOut } from './confidential.ts'

const U = 'conf-user'

beforeAll(async () => {
  const now = new Date()
  await db.insert(users).values({ id: U, email: `${U}@test.invalid`, createdAt: now, updatedAt: now })
  const file = (id: string, filename: string, confidential = false) =>
    ({ id, userId: U, filename, mimeType: 'text/plain', size: 1, confidential, createdAt: now, updatedAt: now })
  await db.insert(uploadedFiles).values([file('c-plain', 'Plain'), file('c-marked', 'Salaries', true), file('c-in-secret', 'Board minutes'), file('c-in-open', 'Handbook')])
  await db.insert(spaces).values([
    { id: 'c-secret', name: 'HR', userId: U, kind: 'collection', offline: true, createdAt: now, updatedAt: now },
    { id: 'c-open', name: 'Public', userId: U, kind: 'collection', createdAt: now, updatedAt: now },
    // A locked *space* is not a confidential collection: it limits where chats run, not what its resources are.
    { id: 'c-locked-space', name: 'Locked space', userId: U, kind: 'space', offline: true, createdAt: now, updatedAt: now },
  ])
  await db.insert(spaceFiles).values([
    { spaceId: 'c-secret', fileId: 'c-in-secret' },
    { spaceId: 'c-open', fileId: 'c-in-open' },
    { spaceId: 'c-locked-space', fileId: 'c-plain' },
  ])
})

const confidentialIds = (where: string) =>
  (sqlite.prepare(`SELECT f.id FROM uploaded_files f WHERE f.user_id = ? ${where} ORDER BY f.id`).all(U) as Array<{ id: string }>).map(r => r.id)

describe('confidentialSql', () => {
  test('a marked resource, or one in a confidential collection, is confidential; nothing else is', () => {
    expect(confidentialIds(`AND ${confidentialSql('f.id')}`)).toEqual(['c-in-secret', 'c-marked'])
  })
  test('withoutConfidential leaves them out, or adds nothing for a turn that may read them', () => {
    expect(confidentialIds(withoutConfidential('f.id', false))).toEqual(['c-in-open', 'c-plain'])
    expect(withoutConfidential('f.id', true)).toBe('')
  })
})

describe('readsConfidential', () => {
  test('names the confidential collections and resources picked, and only those', () => {
    expect(readsConfidential({ collectionIds: ['c-secret', 'c-open', 'c-locked-space'], fileIds: ['c-marked', 'c-plain', 'c-in-secret'] }).sort())
      .toEqual(['Board minutes', 'HR', 'Salaries'])
  })
  test('nothing picked reads nothing', () => {
    expect(readsConfidential({})).toEqual([])
  })
})

describe('parseLockedBy', () => {
  test('reads the stored names and survives anything else', () => {
    expect(parseLockedBy('["HR","Salaries"]')).toEqual(['HR', 'Salaries'])
    expect(parseLockedBy('["HR",3,null]')).toEqual(['HR'])
    for (const raw of [null, undefined, '', 'not json', '{"a":1}']) expect(parseLockedBy(raw)).toEqual([])
  })
})

describe('trackLeftOut', () => {
  test('collects only inside the turn that asked, and each turn separately', async () => {
    expect(trackingLeftOut()).toBe(false)
    noteLeftOut(['ignored'])
    const a = new Set<string>(), b = new Set<string>()
    await Promise.all([
      trackLeftOut(a, async () => { expect(trackingLeftOut()).toBe(true); await Bun.sleep(5); noteLeftOut(['x', 'y']) }),
      trackLeftOut(b, async () => { noteLeftOut(['z']) }),
    ])
    expect([...a]).toEqual(['x', 'y'])
    expect([...b]).toEqual(['z'])
  })
})
