export interface SavedNote { id: string; title: string }

/** A part of a split. `savedId` is set once its note exists, so a retry does not create it again. */
export interface SplitPart { title: string; body: string; tags: string[]; keep: boolean; savedId?: string }

export const isKept = (p: SplitPart) => p.keep && !!p.title.trim() && !!p.body.trim()

/** The notes already created from a split, in order. */
export const savedNotes = (parts: SplitPart[]): SavedNote[] =>
  parts.flatMap(p => p.savedId ? [{ id: p.savedId, title: p.title.trim() }] : [])

/** Creates a note for each kept part that has none yet, reporting each as it is saved; returns the
 *  notes of all kept parts. Throws on the first failure, leaving the reported ones saved. */
export async function saveParts(
  parts: SplitPart[],
  create: (part: SplitPart) => Promise<{ id: string }>,
  onCreated: (index: number, id: string) => void,
): Promise<SavedNote[]> {
  const saved: SavedNote[] = []
  for (const [i, part] of parts.entries()) {
    if (!isKept(part)) continue
    let id = part.savedId
    if (!id) {
      id = (await create(part)).id
      onCreated(i, id)
    }
    saved.push({ id, title: part.title.trim() })
  }
  return saved
}
