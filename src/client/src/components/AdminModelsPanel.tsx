import { useState, useEffect } from 'react'
import { useConfirm } from '../hooks/useConfirm.ts'
import { CloudSpendSummary } from './AdminCloudAccess.tsx'
import { fetchLlmCatalogue, listCloudModels, saveLlmCatalogue, testCloudModel } from '../lib/api.ts'
import { blankModel, entryFor } from '../lib/model-listing.ts'
import { DefaultModels } from './admin-models/DefaultModels.tsx'
import { ProviderCard } from './admin-models/ProviderCard.tsx'
import { ModelCard, type TestResult } from './admin-models/ModelCard.tsx'
import { ModelBrowser } from './admin-models/ModelBrowser.tsx'
import { BUTTON } from './admin-models/adminFields.tsx'
import type { CloudModel, CloudProvider, DefaultModelRole, DefaultModels as Defaults, ListedModel, LlmCatalogue } from '@shared/llm-catalogue.ts'

/** Known OpenAI-compatible providers. Cortecs' billing currency is assumed EUR — check it in its console. */
const PRESETS: Array<Omit<CloudProvider, 'enabled' | 'monthlyCap'>> = [
  { id: 'local-big', label: 'Local server', kind: 'local', baseURL: 'http://', apiKeyEnv: '', currency: 'EUR' },
  // Both report their own cost per response: OpenRouter in credits (= USD), Cortecs in millionths of a euro.
  { id: 'openrouter', label: 'OpenRouter', kind: 'cloud', baseURL: 'https://openrouter.ai/api/v1', apiKeyEnv: 'OPENROUTER_API_KEY', currency: 'USD', reportedCostUnit: 1 },
  { id: 'cortecs', label: 'Cortecs', kind: 'cloud', baseURL: 'https://api.cortecs.ai/v1', apiKeyEnv: 'CORTECS_API_KEY', currency: 'EUR', reportedCostUnit: 0.000001 },
]

const BLANK_PROVIDER: CloudProvider = { id: '', label: '', kind: 'cloud', baseURL: 'https://', apiKeyEnv: '', currency: 'USD', monthlyCap: 0, enabled: false }

function AddProviderButtons({ existing, onAdd }: { existing: CloudProvider[]; onAdd: (preset?: typeof PRESETS[number]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {PRESETS.filter(pr => !existing.some(p => p.id === pr.id)).map(pr => (
        <button key={pr.id} onClick={() => onAdd(pr)} className={BUTTON}>+ {pr.label}</button>
      ))}
      <button onClick={() => onAdd()} className={BUTTON}>+ Other cloud provider</button>
    </div>
  )
}

const INTRO = (
  <p className="text-xs text-gray-500">
    Extra models users can pick for a chat, or set for a monitor, instead of the default: cloud services, metered against budgets, or bigger models on your own network (a local provider must have an address on this machine or LAN).
    A cloud model's prompts — including memory and document excerpts — go to the provider. API keys stay in env; each provider names its env var.
    Image mode and background helpers always use the default models; a locked space allows only local-network providers.
  </p>
)

/** What a provider listed: the models, a failure, or `loading`; `open` shows the browser. */
type Listing = { open: boolean; models?: ListedModel[]; error?: string }

/** Browse, or add by hand, under a provider's models. */
function AddModels({ provider, saved, listing, added, onBrowse, onAdd, onAddBlank }: {
  provider: CloudProvider; saved: boolean; listing?: Listing; added: Set<string>
  onBrowse: () => void; onAdd: (m: ListedModel) => void; onAddBlank: () => void
}) {
  const loading = listing?.open && !listing.models && !listing.error
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={onBrowse} disabled={!saved || loading} title={saved ? undefined : 'Save the provider first'} className={BUTTON}>
          {loading ? 'Loading…' : listing?.open ? 'Close list' : 'Browse models'}
        </button>
        <button onClick={onAddBlank} className={BUTTON}>+ Add manually</button>
        {!saved && <span className="text-xs text-gray-500">Save {provider.label || 'the provider'} to browse its models.</span>}
        {listing?.open && listing.error && <span className="text-xs text-red-400">{listing.error}</span>}
      </div>
      {listing?.open && listing.models && <ModelBrowser models={listing.models} added={added} onAdd={onAdd} />}
    </>
  )
}

/** Admin tab for cloud LLM providers and the models users may pick from them. */
export function AdminModelsPanel() {
  const confirm = useConfirm()
  const [catalogue, setCatalogue] = useState<LlmCatalogue | null>(null)
  const [saved, setSaved] = useState<LlmCatalogue>({ providers: [], models: [] })
  const [keys, setKeys] = useState<Record<string, boolean>>({})
  const [defaults, setDefaults] = useState<Defaults>({})
  const [envModels, setEnvModels] = useState<Record<DefaultModelRole, string | null>>({ chat: null, thinking: null, small: null })
  const [results, setResults] = useState<Record<string, TestResult>>({})
  const [listings, setListings] = useState<Record<string, Listing>>({})
  // Cards keep what is typed in them; a removal shifts their positions, so it starts them afresh.
  const [removals, setRemovals] = useState(0)
  const [status, setStatus] = useState('')

  const load = async () => {
    const d = await fetchLlmCatalogue()
    setCatalogue(d.catalogue)
    setSaved(d.catalogue)
    setKeys(d.keys)
    setDefaults(d.defaults)
    setEnvModels(d.envModels)
  }
  useEffect(() => { load().catch(e => setStatus(String(e))) }, [])

  if (!catalogue) return <p className="text-xs text-gray-500">{status || 'Loading…'}</p>

  const isSavedProvider = (id: string) => saved.providers.some(p => p.id === id)
  const isSavedModel = (id: string) => saved.models.some(m => m.id === id)
  const setProvider = (i: number, p: CloudProvider) => {
    const old = catalogue.providers[i].id
    // An unsaved provider's id may still change; its models follow it.
    const models = catalogue.models.map(m => m.providerId === old ? { ...m, providerId: p.id } : m)
    setCatalogue({ providers: catalogue.providers.map((x, j) => j === i ? p : x), models })
  }
  const setModel = (i: number, m: CloudModel) => setCatalogue({ ...catalogue, models: catalogue.models.map((x, j) => j === i ? m : x) })

  const addProvider = (preset?: typeof PRESETS[number]) =>
    setCatalogue({ ...catalogue, providers: [...catalogue.providers, { ...BLANK_PROVIDER, ...preset }] })

  const removeProvider = async (i: number) => {
    const p = catalogue.providers[i]
    const count = catalogue.models.filter(m => m.providerId === p.id).length
    if (count && !await confirm({ message: `Remove ${p.label || p.id} and its ${count} model(s)? Takes effect on Save.`, confirmLabel: 'Remove', danger: true })) return
    setCatalogue({ providers: catalogue.providers.filter((_, j) => j !== i), models: catalogue.models.filter(m => m.providerId !== p.id) })
    setRemovals(n => n + 1)
  }

  const removeModel = (i: number) => {
    setCatalogue({ ...catalogue, models: catalogue.models.filter((_, j) => j !== i) })
    setRemovals(n => n + 1)
  }
  const addModel = (m: CloudModel) => setCatalogue({ ...catalogue, models: [...catalogue.models, m] })

  /** Opens or closes a provider's list, fetching it the first time or after a failure. */
  const browse = async (providerId: string) => {
    const now = listings[providerId]
    const put = (l: Listing) => setListings(all => ({ ...all, [providerId]: l }))
    if (now?.open || now?.models) { put({ ...now, open: !now.open }); return }
    put({ open: true })
    try {
      put({ open: true, models: await listCloudModels(providerId) })
    } catch (e) {
      put({ open: true, error: e instanceof Error ? e.message : String(e) })
    }
  }

  const handleSave = async () => {
    try {
      await saveLlmCatalogue(catalogue)
      await load()
      setListings({})
      setStatus('Saved ✓')
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e))
    }
  }

  const runTest = async (id: string) => {
    setResults(r => ({ ...r, [id]: 'running' }))
    const result = await testCloudModel(id).catch(e => ({ ok: false, ms: 0, info: String(e) }))
    setResults(r => ({ ...r, [id]: result }))
  }

  return (
    <div className="flex flex-col gap-6">
      <DefaultModels catalogue={saved} defaults={defaults} envModels={envModels} onSaved={setDefaults} />
      {INTRO}
      <div className="flex flex-col gap-3">
        <p className="text-xs font-semibold text-gray-300 uppercase tracking-wider">Providers and their models</p>
        {catalogue.providers.map((p, i) => (
          <section key={`${removals}-${i}`} className="flex flex-col gap-2">
            <ProviderCard provider={p} saved={isSavedProvider(p.id)} keySet={keys[p.apiKeyEnv]}
              onChange={v => setProvider(i, v)} onRemove={() => removeProvider(i)} />
            <div className="flex flex-col gap-2 pl-4 border-l border-gray-800">
              {catalogue.models.map((m, j) => m.providerId === p.id && (
                <ModelCard key={j} model={m} provider={p} saved={isSavedModel(m.id)} result={results[m.id]}
                  listed={listings[p.id]?.models?.find(l => l.model === m.model)}
                  onChange={v => setModel(j, v)} onTest={() => runTest(m.id)} onRemove={() => removeModel(j)} />
              ))}
              <AddModels provider={p} saved={isSavedProvider(p.id)} listing={listings[p.id]}
                added={new Set(catalogue.models.filter(m => m.providerId === p.id).map(m => m.model))}
                onBrowse={() => browse(p.id)} onAddBlank={() => addModel(blankModel(p.id))}
                onAdd={l => addModel(entryFor(l, p, catalogue.models.map(m => m.id)))} />
            </div>
          </section>
        ))}
        <AddProviderButtons existing={catalogue.providers} onAdd={addProvider} />
      </div>
      <div className="flex items-center gap-3">
        <button onClick={handleSave} className="px-4 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-sm font-medium">Save</button>
        {status && <span className="text-xs text-gray-400">{status}</span>}
      </div>
      <div className="flex flex-col gap-3 border-t border-gray-800 pt-5">
        <p className="text-xs font-semibold text-gray-300 uppercase tracking-wider">Spend</p>
        <CloudSpendSummary providers={saved.providers} />
      </div>
    </div>
  )
}
