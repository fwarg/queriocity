import { useState } from 'react'
import { ATTACHMENT_HARD_MAX_CHARS, CONTEXT_LIMIT_KINDS, limitCharsFor, MIN_SHARE_PERCENT, type ContextLimit, type ContextLimitKind } from '@shared/context-limits.ts'

const INPUT = 'w-28 px-3 py-1.5 rounded bg-gray-800 border border-gray-700 text-sm text-gray-100 focus:outline-none focus:border-blue-500'
const LABEL = 'flex flex-col gap-1 text-xs text-gray-500'
/** Models shown before "show all": the default first, then the catalogue's. */
const MODELS_SHOWN = 3

/** The limits as typed; `parseContextLimits` turns them into numbers. */
export type ContextLimitDrafts = Record<ContextLimitKind, { share: string; ceiling: string }>

export const toDrafts = (limits: Record<ContextLimitKind, ContextLimit>): ContextLimitDrafts =>
  Object.fromEntries(CONTEXT_LIMIT_KINDS.map(k => [k, { share: String(limits[k].sharePercent), ceiling: limits[k].ceilingChars ? String(limits[k].ceilingChars) : '' }])) as ContextLimitDrafts

export interface PageBounds { scrapeMaxChars: number; minUrlContextChars: number }

const ceilingBounds = (page: PageBounds): Record<ContextLimitKind, [number, number]> => ({
  rss: [5000, 2_000_000], attachment: [1000, ATTACHMENT_HARD_MAX_CHARS], url: [page.minUrlContextChars, page.scrapeMaxChars],
})

const NAMES: Record<ContextLimitKind, string> = { rss: 'RSS feeds per monitor run', attachment: 'Each attached file', url: 'Each web page' }
const HELP: Record<ContextLimitKind, string> = {
  rss: 'News content fetched for one run, split over its feeds.',
  attachment: 'More of a file is cut, and the message box says so before sending.',
  url: 'Pasted or fetched by the model. More is summarized or cut, per the setting under Search.',
}

/** The limits as numbers (an empty ceiling is none), or what is wrong with the first bad one. */
export function parseContextLimits(drafts: ContextLimitDrafts, page: PageBounds): Record<ContextLimitKind, ContextLimit> | string {
  const parsed = {} as Record<ContextLimitKind, ContextLimit>
  for (const kind of CONTEXT_LIMIT_KINDS) {
    const sharePercent = Number(drafts[kind].share)
    const ceilingChars = Number(drafts[kind].ceiling)
    const [min, max] = ceilingBounds(page)[kind]
    if (!drafts[kind].share.trim() || !Number.isInteger(sharePercent) || sharePercent < MIN_SHARE_PERCENT || sharePercent > 100) return `${NAMES[kind]}: the share must be ${MIN_SHARE_PERCENT}–100 %.`
    if (ceilingChars !== 0 && (!Number.isInteger(ceilingChars) || ceilingChars < min || ceilingChars > max)) return `${NAMES[kind]}: the ceiling must be empty or ${min}–${max} characters.`
    parsed[kind] = { sharePercent, ceilingChars }
  }
  return parsed
}

/** What a limit comes to for one model, as the server works it out (lib/context-limits.ts). */
function effectiveChars(kind: ContextLimitKind, inputChars: number, limit: ContextLimit, page: PageBounds): number {
  const chars = limitCharsFor(inputChars, limit)
  if (kind === 'url') return Math.min(page.scrapeMaxChars, Math.max(page.minUrlContextChars, chars))
  return kind === 'attachment' ? Math.min(chars, ATTACHMENT_HARD_MAX_CHARS) : chars
}

/** Admin settings for how much of a model's context each kind of content may take. */
export function AdminContextLimits({ drafts, onChange, models, page }: {
  drafts: ContextLimitDrafts; onChange: (d: ContextLimitDrafts) => void
  models: Array<{ label: string; inputChars: number }>; page: PageBounds
}) {
  const [showAll, setShowAll] = useState(false)
  const parsed = parseContextLimits(drafts, page)
  const set = (kind: ContextLimitKind, field: 'share' | 'ceiling', value: string) => onChange({ ...drafts, [kind]: { ...drafts[kind], [field]: value } })
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-gray-500">
        How much one item may take: a share of what the running model can read, so it follows the model, and optionally a ceiling in characters, to hold down cost and how long a local model reads.
      </p>
      {CONTEXT_LIMIT_KINDS.map(kind => (
        <div key={kind} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-48">
            <p className="text-xs text-gray-400 font-medium">{NAMES[kind]}</p>
            <p className="text-xs text-gray-500">{HELP[kind]}</p>
          </div>
          <label className={LABEL}>Share, %
            <input type="number" min={MIN_SHARE_PERCENT} max={100} step={5} value={drafts[kind].share} aria-label={`${NAMES[kind]}: share`} onChange={e => set(kind, 'share', e.target.value)} className={INPUT} />
          </label>
          <label className={LABEL}>Ceiling, characters
            <input type="number" min={0} step={5000} value={drafts[kind].ceiling} placeholder="none" aria-label={`${NAMES[kind]}: ceiling`} onChange={e => set(kind, 'ceiling', e.target.value)} className={INPUT} />
          </label>
        </div>
      ))}
      {typeof parsed === 'string' ? <p className="text-xs text-red-400">{parsed}</p> : (
        <table className="w-full text-xs text-gray-400">
          <thead>
            <tr className="text-left text-gray-500"><th className="font-normal py-1">Characters allowed</th><th className="font-normal">Feeds</th><th className="font-normal">File</th><th className="font-normal">Page</th></tr>
          </thead>
          <tbody>
            {models.slice(0, showAll ? undefined : MODELS_SHOWN).map((m, i) => (
              <tr key={i} className="border-t border-gray-800/40">
                <td className="py-1 pr-2">{m.label}</td>
                {CONTEXT_LIMIT_KINDS.map(kind => <td key={kind}>{effectiveChars(kind, m.inputChars, parsed[kind], page).toLocaleString('en')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {models.length > MODELS_SHOWN && <button onClick={() => setShowAll(!showAll)} className="self-start text-xs text-blue-400 hover:text-blue-300">{showAll ? 'Show fewer' : `Show all ${models.length} models`}</button>}
    </div>
  )
}
