import { useState } from 'react'
import type { ListedModel } from '@shared/llm-catalogue.ts'
import { describeListed } from '../../lib/model-listing.ts'
import { BUTTON, INPUT } from './adminFields.tsx'

/** Rows drawn at once; OpenRouter lists hundreds, and the search narrows them. */
const SHOWN = 50

/** What a provider lists, searchable, each model addable to the catalogue. */
export function ModelBrowser({ models, added, onAdd }: { models: ListedModel[]; added: Set<string>; onAdd: (m: ListedModel) => void }) {
  const [query, setQuery] = useState('')
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = models.filter(m => words.every(w => `${m.model} ${m.label}`.toLowerCase().includes(w)))
  return (
    <div className="flex flex-col gap-2 border border-gray-800 rounded p-3">
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={`Search ${models.length} models`} aria-label="Search models" className={INPUT} />
      <ul className="flex flex-col max-h-72 overflow-y-auto divide-y divide-gray-800">
        {found.slice(0, SHOWN).map(m => (
          <li key={m.model} className="flex items-center gap-3 py-1.5">
            <div className="flex-1 min-w-0">
              <p className="text-sm text-gray-200 truncate">{m.model}</p>
              <p className="text-xs text-gray-500">{describeListed(m) || 'The provider gives no details; check the context size after adding.'}</p>
            </div>
            <button onClick={() => onAdd(m)} disabled={added.has(m.model)} aria-label={`Add ${m.model}`} className={`${BUTTON} shrink-0`}>
              {added.has(m.model) ? 'Added' : 'Add'}
            </button>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p className="text-xs text-gray-500">No model matches.</p>}
      {found.length > SHOWN && <p className="text-xs text-gray-500">Showing {SHOWN} of {found.length}; search to narrow it down.</p>}
    </div>
  )
}
