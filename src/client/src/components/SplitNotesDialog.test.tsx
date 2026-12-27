/** Saving a split that fails half way: what is saved stays saved, and is not saved twice. */
import { describe, expect, test } from 'bun:test'
import { fireEvent, render, screen, waitFor, withDom } from '../test-support/render.ts'
import type { SavedNote } from '../lib/split-notes.ts'
import { SplitNotesDialog } from './SplitNotesDialog.tsx'

const api = withDom()

/** Opens the dialog on a two-part split whose note titled `failing.title` cannot be saved. */
async function openDialog() {
  const created: string[] = []
  const failing = { title: 'Second' }
  const closed: Array<SavedNote[] | null> = []
  api.routes = {
    'GET /api/files/tags': () => [],
    'POST /api/files/split': () => ({ parts: [{ title: 'First', body: 'One.' }, { title: 'Second', body: 'Two.' }], overview: { title: 'Both', body: '' } }),
    'POST /api/files/notes': body => {
      const { title } = body as { title: string }
      if (title === failing.title) return Response.json({ error: 'disk full' }, { status: 500 })
      created.push(title)
      return { id: `id-${title}` }
    },
  }
  render(<SplitNotesDialog title="Answer" body="One. Two." options={{}} onClose={() => closed.push(null)} onSaved={notes => closed.push(notes)} />)
  await screen.findByDisplayValue('First')
  return { created, failing, closed }
}
const save = () => fireEvent.click(screen.getByRole('button', { name: /^Save \d/ }))

describe('SplitNotesDialog', () => {
  test('saving again after a failure creates only what is missing', async () => {
    const { created, failing, closed } = await openDialog()
    save()
    await screen.findByText(/1 note was saved/)
    expect(created).toEqual(['First'])
    expect(closed).toEqual([])
    // The saved part can no longer be edited, and asking for a new split would lose track of it.
    expect((screen.getByDisplayValue('First').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true)
    expect((screen.getByDisplayValue('Second').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

    failing.title = ''
    save()
    await waitFor(() => expect(closed).toHaveLength(1))
    expect(created).toEqual(['First', 'Second', 'Both'])
    expect(closed[0]?.map(n => n.id)).toEqual(['id-First', 'id-Second', 'id-Both'])
  })

  test('closing after a failure reports the notes that were saved', async () => {
    const { closed } = await openDialog()
    save()
    await screen.findByText(/1 note was saved/)
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
    expect(closed).toEqual([[{ id: 'id-First', title: 'First' }]])
  })

  test('closing with nothing saved is a plain cancel', async () => {
    const { created, closed } = await openDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(closed).toEqual([null])
    expect(created).toEqual([])
  })
})
