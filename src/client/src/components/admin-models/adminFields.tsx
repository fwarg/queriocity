import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { CATALOGUE_ID_RE, type ExtraBody } from '@shared/llm-catalogue.ts'

export const INPUT = 'px-2 py-1 rounded bg-gray-800 border border-gray-700 text-sm text-gray-100 focus:outline-none focus:border-blue-500 disabled:opacity-60'
export const LABEL = 'flex flex-col gap-1 text-xs text-gray-400'
export const BUTTON = 'px-3 py-1 rounded bg-gray-800 hover:bg-gray-700 text-xs disabled:opacity-50'

export function TextField({ label, value, onChange, placeholder, disabled, wide }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean; wide?: boolean
}) {
  return (
    <label className={`${LABEL} ${wide ? 'flex-1 min-w-48' : ''}`}>{label}
      <input type="text" value={value} placeholder={placeholder} disabled={disabled} onChange={e => onChange(e.target.value)} className={INPUT} />
    </label>
  )
}

/** Queriocity's own id for an entry: checked as typed, since a bad one only fails on Save otherwise. */
export function IdField({ value, saved, onChange, placeholder, hint }: {
  value: string; saved: boolean; onChange: (v: string) => void; placeholder: string; hint?: string
}) {
  const invalid = !!value && !CATALOGUE_ID_RE.test(value)
  return (
    <label className={LABEL}>Id (fixed once saved)
      <input type="text" value={value} placeholder={placeholder} disabled={saved} onChange={e => onChange(e.target.value)}
        className={`${INPUT} ${invalid ? 'border-red-500' : ''}`} />
      {invalid && <span className="text-red-400 max-w-[16rem]">Only lowercase letters, digits and dashes. {hint}</span>}
    </label>
  )
}

export function NumberField({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <label className={LABEL}>{label}
      <input type="number" min={0} step={step} value={value} onChange={e => onChange(Number(e.target.value))} className={`${INPUT} w-28`} />
    </label>
  )
}

/** Provider-specific request fields as JSON; kept as typed until it parses to an object. */
export function ExtraBodyField({ value, onChange, label, placeholder }: {
  value?: ExtraBody; onChange: (v: ExtraBody | undefined) => void; label: string; placeholder: string
}) {
  const [text, setText] = useState(value ? JSON.stringify(value) : '')
  const [invalid, setInvalid] = useState(false)
  const update = (t: string) => {
    setText(t)
    if (!t.trim()) { setInvalid(false); onChange(undefined); return }
    try {
      const parsed = JSON.parse(t)
      const ok = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      setInvalid(!ok)
      if (ok) onChange(parsed)
    } catch {
      setInvalid(true)
    }
  }
  return (
    <label className={LABEL}>{label}
      <input type="text" value={text} onChange={e => update(e.target.value)} placeholder={placeholder} className={`${INPUT} font-mono`} />
      {invalid && <span className="text-amber-400">Not a JSON object yet — the last valid value is kept.</span>}
    </label>
  )
}

/** One provider or model as a row that folds out; new entries start open, since they need filling in. */
export function FoldRow({ title, subtitle, defaultOpen, aside, enabled, onEnabled, children }: {
  title: string; subtitle?: string; defaultOpen: boolean; aside?: ReactNode
  enabled: boolean; onEnabled: (v: boolean) => void; children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="flex flex-col gap-3 border border-gray-800 rounded p-3">
      <div className="flex items-center gap-2 min-w-0">
        <input type="checkbox" checked={enabled} onChange={e => onEnabled(e.target.checked)} aria-label={`Enable ${title || 'new entry'}`} className="shrink-0 accent-blue-500 w-3.5 h-3.5" />
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex flex-1 items-center gap-2 min-w-0 text-left">
          <span className="text-sm font-medium text-gray-200 truncate">{title || '(new)'}</span>
          {subtitle && <span className="text-xs text-gray-500 truncate">{subtitle}</span>}
        </button>
        {aside}
        <button onClick={() => setOpen(!open)} aria-label={open ? 'Fold' : 'Edit'} className="shrink-0 text-gray-500 hover:text-gray-300">
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      </div>
      {open && children}
    </div>
  )
}

/** Settings few need, folded away. */
export function Advanced({ children }: { children: ReactNode }) {
  return (
    <details>
      <summary className="cursor-pointer text-xs text-gray-400 hover:text-gray-300 w-fit">Advanced</summary>
      <div className="flex flex-col gap-3 pt-3">{children}</div>
    </details>
  )
}
