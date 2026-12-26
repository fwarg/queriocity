import type { CloudProvider, ProviderKind } from '@shared/llm-catalogue.ts'
import { Advanced, BUTTON, ExtraBodyField, FoldRow, IdField, INPUT, LABEL, NumberField, TextField } from './adminFields.tsx'

export function ProviderCard({ provider, saved, keySet, onChange, onRemove }: {
  provider: CloudProvider; saved: boolean; keySet?: boolean; onChange: (p: CloudProvider) => void; onRemove: () => void
}) {
  const set = <K extends keyof CloudProvider>(k: K, v: CloudProvider[K]) => onChange({ ...provider, [k]: v })
  const aside = <>
    <KindTag kind={provider.kind} />
    {saved && provider.apiKeyEnv && (
      <span className={`shrink-0 text-xs ${keySet ? 'text-green-400' : 'text-amber-400'}`}>
        {keySet ? 'key set' : `key missing — set ${provider.apiKeyEnv}`}
      </span>
    )}
  </>
  return (
    <FoldRow title={provider.label} subtitle={provider.id} defaultOpen={!saved} aside={aside} enabled={provider.enabled} onEnabled={v => set('enabled', v)}>
      <div className="flex flex-wrap gap-4">
        <label className={LABEL}>Kind
          <select value={provider.kind} onChange={e => set('kind', e.target.value as ProviderKind)} className={INPUT}>
            <option value="cloud">Cloud (metered)</option>
            <option value="local">Local network</option>
          </select>
        </label>
        <IdField value={provider.id} saved={saved} onChange={v => set('id', v)} placeholder="openrouter" />
        <TextField label="Label" value={provider.label} onChange={v => set('label', v)} />
        <TextField label="Base URL" value={provider.baseURL} onChange={v => set('baseURL', v)} wide />
      </div>
      <div className="flex flex-wrap gap-4 items-end">
        <TextField label={provider.kind === 'local' ? 'API key env var (optional)' : 'API key env var'} value={provider.apiKeyEnv} onChange={v => set('apiKeyEnv', v.toUpperCase())} placeholder="OPENROUTER_API_KEY" />
        {/* A local provider is not metered, so it has no currency or cap. */}
        {provider.kind === 'cloud' && <>
          <TextField label="Currency" value={provider.currency} onChange={v => set('currency', v.toUpperCase())} />
          <NumberField label={`Monthly cap, ${provider.currency} (0 = none)`} value={provider.monthlyCap} onChange={v => set('monthlyCap', v)} step={5} />
        </>}
        <button onClick={onRemove} className={`${BUTTON} text-red-300`}>Remove</button>
      </div>
      <Advanced>
        {provider.kind === 'cloud' && <ReportedCostField value={provider.reportedCostUnit} currency={provider.currency} onChange={v => set('reportedCostUnit', v)} />}
        <ExtraBodyField value={provider.extraBody} onChange={v => set('extraBody', v)}
          label="Extra request fields (JSON, sent with every call)" placeholder='{"preference": "cost", "eu_native": true}' />
      </Advanced>
    </FoldRow>
  )
}

const REPORTED_COST_UNITS: Array<[number | undefined, string]> = [
  [undefined, 'Not reported — estimate from prices'],
  [1, 'In whole {currency} (OpenRouter)'],
  [0.000001, 'In millionths of {currency} (Cortecs)'],
]

/** Whether the provider's own per-response cost is used, and in which unit. */
function ReportedCostField({ value, currency, onChange }: { value?: number; currency: string; onChange: (v: number | undefined) => void }) {
  return (
    <label className={LABEL}>Cost reported by the provider
      <select value={String(value ?? '')} onChange={e => onChange(e.target.value ? Number(e.target.value) : undefined)} className={INPUT}>
        {REPORTED_COST_UNITS.map(([unit, label]) => (
          <option key={String(unit)} value={String(unit ?? '')}>{label.replace('{currency}', currency)}</option>
        ))}
      </select>
    </label>
  )
}

/** Same colours as the answer badges: amber for what leaves the server, grey for what stays. */
function KindTag({ kind }: { kind: ProviderKind }) {
  return kind === 'cloud'
    ? <span className="shrink-0 rounded px-1.5 text-[11px] bg-amber-900/40 text-amber-300">Cloud</span>
    : <span className="shrink-0 rounded px-1.5 text-[11px] bg-gray-800 text-gray-400">Local</span>
}
