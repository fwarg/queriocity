import type { CloudModel, CloudModelRole, CloudProvider, ListedModel } from '@shared/llm-catalogue.ts'
import { describeListed, listingUpdate } from '../../lib/model-listing.ts'
import { Advanced, BUTTON, ExtraBodyField, FoldRow, IdField, INPUT, LABEL, NumberField, TextField } from './adminFields.tsx'

export type TestResult = { ok: boolean; ms: number; info: string } | 'running'

export function ModelCard({ model, provider, saved, listed, result, onChange, onRemove, onTest }: {
  model: CloudModel; provider: CloudProvider; saved: boolean; listed?: ListedModel; result?: TestResult
  onChange: (m: CloudModel) => void; onRemove: () => void; onTest: () => void
}) {
  const set = <K extends keyof CloudModel>(k: K, v: CloudModel[K]) => onChange({ ...model, [k]: v })
  const update = listed && listingUpdate(model, listed, provider)
  const metered = provider.kind !== 'local'
  return (
    <FoldRow title={model.label} subtitle={model.model} defaultOpen={!saved} enabled={model.enabled} onEnabled={v => set('enabled', v)}
      aside={update && <span className="shrink-0 text-xs text-amber-400">differs from provider</span>}>
      {listed && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
          <span>The provider lists: {describeListed(listed) || 'no details'}</span>
          {update && <button onClick={() => onChange({ ...model, ...update })} className={BUTTON}>Apply</button>}
          {metered && listed.currency && listed.currency !== provider.currency && (
            <span className="text-amber-400">Its prices are in {listed.currency}, this provider is set to {provider.currency}: enter them by hand.</span>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-4">
        <IdField value={model.id} saved={saved} onChange={v => set('id', v)} placeholder="glm-5-flash" hint="The provider's own name, with dots or colons, goes in “Model name at the provider”." />
        <TextField label="Label" value={model.label} onChange={v => set('label', v)} />
        <TextField label="Model name at the provider" value={model.model} onChange={v => set('model', v)} placeholder="vendor/model" wide />
      </div>
      <div className="flex flex-wrap gap-4">
        <label className={LABEL}>Use for
          <select value={model.role} onChange={e => set('role', e.target.value as CloudModelRole)} className={INPUT}>
            <option value="chat">Chat</option>
            <option value="thinking">Thinking</option>
            <option value="both">Both</option>
          </select>
        </label>
        <NumberField label="Context tokens" value={model.contextTokens} onChange={v => set('contextTokens', v)} step={1024} />
        <NumberField label="Max output tokens" value={model.maxOutputTokens} onChange={v => set('maxOutputTokens', v)} step={1000} />
        {metered && <>
          <NumberField label={`${provider.currency} / M input`} value={model.priceIn} onChange={v => set('priceIn', v)} step={0.01} />
          <NumberField label={`${provider.currency} / M output`} value={model.priceOut} onChange={v => set('priceOut', v)} step={0.01} />
        </>}
      </div>
      {metered && (
        <Advanced>
          <ExtraBodyField value={model.extraBody} onChange={v => set('extraBody', v)}
            label="Extra request fields for this model (JSON, applied over the provider's)" placeholder='{"allowed_providers": ["…"], "provider_order": "custom"}' />
        </Advanced>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onTest} disabled={!saved || result === 'running'} className={BUTTON} title={saved ? 'Sends one tiny request using the saved settings' : 'Save first'}>
          {result === 'running' ? 'Testing…' : 'Test'}
        </button>
        <button onClick={onRemove} className={`${BUTTON} text-red-300`}>Remove</button>
        {result && result !== 'running' && (
          <span className={`text-xs break-all ${result.ok ? 'text-green-400' : 'text-red-400'}`}>
            {result.ok ? '✓' : '✗'} {result.ms} ms — {result.info || '(empty reply)'}
          </span>
        )}
      </div>
    </FoldRow>
  )
}
