import { CATALOGUE_ID_RE, type CloudModel, type CloudProvider, type ListedModel } from '@shared/llm-catalogue.ts'

/** Prefill ceilings: filling a 1M-token window on every step is slow and expensive, so more is opt-in. */
const PREFILL_CONTEXT_TOKENS = 256_000
const PREFILL_OUTPUT_TOKENS = 8_000

export const blankModel = (providerId: string): CloudModel => ({
  id: '', providerId, model: '', label: '', role: 'chat', contextTokens: 32768, maxOutputTokens: PREFILL_OUTPUT_TOKENS, priceIn: 0, priceOut: 0, enabled: false,
})

/** A catalogue id from the provider's name for a model, made unique among `taken`. */
export function idFor(providerId: string, model: string, taken: string[]): string {
  const name = model.slice(model.lastIndexOf('/') + 1).toLowerCase()
  const slug = `${providerId}-${name}`.replace(/[^a-z0-9]+/g, '-').replace(/^-/, '').slice(0, 36).replace(/-$/, '')
  const base = CATALOGUE_ID_RE.test(slug) ? slug : 'model'
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}

/** Whether the listed price can be entered as is: local providers have none, and prices are in the provider's currency. */
export const priceUsable = (listed: ListedModel, provider: CloudProvider): boolean =>
  provider.kind === 'cloud' && listed.priceIn !== undefined && listed.priceOut !== undefined && listed.currency === provider.currency

/** A filled-in catalogue entry for a listed model. */
export function entryFor(listed: ListedModel, provider: CloudProvider, taken: string[]): CloudModel {
  const blank = blankModel(provider.id)
  return {
    ...blank,
    id: idFor(provider.id, listed.model, taken),
    model: listed.model,
    // OpenRouter names models "Vendor: Model"; the vendor is noise in the picker.
    label: listed.label.replace(/^[^:]+: /, '').slice(0, 80),
    // Schema minimums: 1024 and 256.
    contextTokens: Math.max(1024, Math.min(listed.contextTokens ?? blank.contextTokens, PREFILL_CONTEXT_TOKENS)),
    maxOutputTokens: Math.max(256, Math.min(listed.maxOutputTokens ?? blank.maxOutputTokens, PREFILL_OUTPUT_TOKENS)),
    ...(priceUsable(listed, provider) && { priceIn: listed.priceIn, priceOut: listed.priceOut }),
    enabled: true,
  }
}

/** What to change in an entry to agree with the listing: its price, and limits set above the listed
 *  ones. Limits below are the admin's choice. Null when nothing differs. */
export function listingUpdate(entry: CloudModel, listed: ListedModel, provider: CloudProvider): Partial<CloudModel> | null {
  const update: Partial<CloudModel> = {}
  if (priceUsable(listed, provider) && (entry.priceIn !== listed.priceIn || entry.priceOut !== listed.priceOut)) {
    update.priceIn = listed.priceIn
    update.priceOut = listed.priceOut
  }
  if (listed.contextTokens && entry.contextTokens > listed.contextTokens) update.contextTokens = listed.contextTokens
  if (listed.maxOutputTokens && entry.maxOutputTokens > listed.maxOutputTokens) update.maxOutputTokens = listed.maxOutputTokens
  return Object.keys(update).length ? update : null
}

const tokens = (n: number) => n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)

/** One line on what the provider states: "1049k context · 0.3 / 1.2 USD per M · tools · vision". */
export function describeListed(m: ListedModel): string {
  return [
    m.contextTokens && `${tokens(m.contextTokens)} context`,
    m.maxOutputTokens && `${tokens(m.maxOutputTokens)} output`,
    m.priceIn !== undefined && m.priceOut !== undefined && `${m.priceIn} / ${m.priceOut} ${m.currency ?? ''} per M`,
    m.tools === false ? 'no tools' : m.tools && 'tools',
    m.vision && 'vision',
  ].filter(Boolean).join(' · ')
}
