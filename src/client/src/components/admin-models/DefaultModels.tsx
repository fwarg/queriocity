import { useState } from 'react'
import { DEFAULT_MODEL_ROLES, defaultModelProblem, type DefaultModelRole, type DefaultModels as Defaults, type LlmCatalogue } from '@shared/llm-catalogue.ts'
import { saveDefaultModels } from '../../lib/api.ts'
import { INPUT, LABEL } from './adminFields.tsx'

const ROLE_LABELS: Record<DefaultModelRole, string> = { chat: 'Chat', thinking: 'Thinking', small: 'Small (background helpers)' }

/** Which model each role runs on when nobody picks one. Saved as chosen; offers the saved catalogue only. */
export function DefaultModels({ catalogue, defaults, envModels, onSaved }: {
  catalogue: LlmCatalogue; defaults: Defaults; envModels: Record<DefaultModelRole, string | null>; onSaved: (d: Defaults) => void
}) {
  const [status, setStatus] = useState('')
  const choose = async (role: DefaultModelRole, id: string) => {
    const next = { ...defaults, [role]: id || undefined }
    try {
      await saveDefaultModels(next)
      onSaved(next)
      setStatus('Saved ✓')
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold text-gray-300 uppercase tracking-wider">Default models</p>
      <p className="text-xs text-gray-500">
        Used when no model is picked, and always for locked chats, so only enabled local-network models can be chosen. Takes effect at once.
        The chat default also runs image mode and describes uploaded images: it needs tool support, and vision for images.
      </p>
      <div className="flex flex-wrap gap-4">
        {DEFAULT_MODEL_ROLES.map(role => {
          const chosen = defaults[role] ?? ''
          const options = catalogue.models.filter(m => !defaultModelProblem(catalogue, role, m.id))
          return (
            <label key={role} className={LABEL}>{ROLE_LABELS[role]}
              <select value={chosen} onChange={e => choose(role, e.target.value)} className={`${INPUT} max-w-64`}>
                <option value="">{envModels[role] ? `From env: ${envModels[role]}` : 'Same as chat'}</option>
                {options.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                {chosen && !options.some(m => m.id === chosen) && <option value={chosen}>{chosen} (unavailable, env is used)</option>}
              </select>
            </label>
          )
        })}
      </div>
      {status && <span className="text-xs text-gray-400">{status}</span>}
    </div>
  )
}
