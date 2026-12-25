import { describe, expect, test } from 'bun:test'
import { saveParts, savedNotes, type SplitPart } from './split-notes.ts'

const part = (title: string, extra: Partial<SplitPart> = {}): SplitPart => ({ title, body: 'text', tags: [], keep: true, ...extra })

describe('saving a split', () => {
  test('a retry after a failure creates only the notes still missing', async () => {
    let parts = [part('A'), part('B'), part('C')]
    const created: string[] = []
    let failOn = 'B'
    const create = async (p: SplitPart) => {
      if (p.title === failOn) throw new Error('offline')
      created.push(p.title)
      return { id: `id-${p.title}` }
    }
    const onCreated = (index: number, id: string) => { parts = parts.map((p, i) => i === index ? { ...p, savedId: id } : p) }

    await expect(saveParts(parts, create, onCreated)).rejects.toThrow('offline')
    expect(savedNotes(parts)).toEqual([{ id: 'id-A', title: 'A' }])

    failOn = ''
    const all = await saveParts(parts, create, onCreated)
    expect(created).toEqual(['A', 'B', 'C'])
    expect(all.map(n => n.id)).toEqual(['id-A', 'id-B', 'id-C'])
  })

  test('dropped and empty parts are skipped without shifting the index reported', async () => {
    const reported: number[] = []
    await saveParts([part('A', { keep: false }), part(' '), part('C')], async () => ({ id: 'c' }), i => reported.push(i))
    expect(reported).toEqual([2])
  })
})
