import { useEffect, useState } from 'react'
import { defaultModelProblem, type ProviderKind } from '@shared/llm-catalogue.ts'
import { fetchLlmCatalogue, fetchModelChoices } from '../lib/api.ts'
import { useT } from '../lib/i18n.tsx'

const optionLabel = (o: Option) => o.kind === 'cloud' ? `${o.label} (${o.provider})` : o.label

interface Option { id: string; label: string; kind: ProviderKind; provider: string }

/** The models a monitor may run on. A global one runs for every subscriber, so only an admin's local
 *  models; a private one, whatever its owner may pick for a chat. */
async function loadOptions(isGlobal: boolean): Promise<Option[]> {
  if (!isGlobal) {
    const models = (await fetchModelChoices())?.models ?? []
    return models.filter(m => m.role !== 'thinking').map(m => ({ id: m.id, label: m.label, kind: m.kind, provider: m.providerLabel }))
  }
  const { catalogue } = await fetchLlmCatalogue()
  return catalogue.models.filter(m => !defaultModelProblem(catalogue, 'chat', m.id)).map(m => ({ id: m.id, label: m.label, kind: 'local', provider: '' }))
}

/** The monitor editor's model choice; nothing to show when only the default is available. */
export function MonitorModelField({ value, onChange, isGlobal, cloudConsent }: {
  value: string | null; onChange: (id: string | null) => void; isGlobal: boolean; cloudConsent?: () => Promise<boolean>
}) {
  const t = useT()
  const [options, setOptions] = useState<Option[] | null>(null)
  useEffect(() => { loadOptions(isGlobal).then(setOptions).catch(() => setOptions([])) }, [isGlobal])
  if (!options || (!options.length && !value)) return null

  const chosen = options.find(o => o.id === value)
  const choose = async (id: string) => {
    if (options.find(o => o.id === id)?.kind === 'cloud' && !await cloudConsent?.()) return
    onChange(id || null)
  }
  return (
    <div>
      <label className="block text-xs text-gray-400">{t('monitorEdit.model')}
        <select
          value={value ?? ''}
          onChange={e => choose(e.target.value)}
          className="mt-1 w-full rounded bg-gray-800 border border-gray-700 px-2 py-1.5 text-sm text-gray-100 focus:outline-none focus:border-blue-500"
        >
          <option value="">{t('model.default')}</option>
          {options.map(o => <option key={o.id} value={o.id}>{optionLabel(o)}</option>)}
          {value && !chosen && <option value={value}>{t('monitorEdit.modelUnavailable', { id: value })}</option>}
        </select>
      </label>
      {chosen?.kind === 'cloud' && <p className="mt-1 text-xs text-amber-400">{t('monitorEdit.modelCloudNote', { provider: chosen.provider })}</p>}
    </div>
  )
}
