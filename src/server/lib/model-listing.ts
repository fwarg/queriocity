/** Lists what a provider offers from its OpenAI-style `/models`, so the admin picks models instead of
 *  typing them. Only `id` is standard; limits and prices are read where a known provider states them. */

import type { CloudProvider, ListedModel } from '../../shared/llm-catalogue.ts'

const LIST_TIMEOUT_MS = 15_000
const MAX_LIST_BYTES = 20_000_000

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const obj = (v: unknown): Json => isObject(v) ? v : {}
/** A token count: a positive whole number, else unknown. */
const count = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined
/** A price; negative ones (OpenRouter's routers) mean "varies". */
const price = (v: unknown, perMillion = 1) => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Number((n * perMillion).toPrecision(6)) : undefined
}
const includes = (list: unknown, ...wanted: string[]) =>
  Array.isArray(list) ? wanted.some(w => list.includes(w)) : undefined

const withoutUnknowns = (m: ListedModel): ListedModel =>
  Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)) as unknown as ListedModel

/** One listed model; null for an entry without an id or one that does not answer in text. */
function normalise(raw: unknown): ListedModel | null {
  const m = obj(raw)
  if (typeof m.id !== 'string' || !m.id) return null
  const architecture = obj(m.architecture)
  const pricing = obj(m.pricing)
  if (includes(m.output_modalities ?? architecture.output_modalities, 'text') === false) return null
  // Cortecs prices per million tokens and names its currency; OpenRouter prices per token, in USD.
  const perToken = pricing.prompt !== undefined
  return withoutUnknowns({
    model: m.id,
    label: typeof m.name === 'string' && m.name ? m.name : m.id,
    // Cortecs, OpenRouter, vLLM. llama.cpp's n_ctx_train is left out: it is not the window being served.
    contextTokens: count(m.context_size) ?? count(m.context_length) ?? count(m.max_model_len),
    maxOutputTokens: count(m.max_output_tokens) ?? count(obj(m.top_provider).max_completion_tokens),
    priceIn: perToken ? price(pricing.prompt, 1_000_000) : price(pricing.input_token),
    priceOut: perToken ? price(pricing.completion, 1_000_000) : price(pricing.output_token),
    currency: perToken ? 'USD' : typeof pricing.currency === 'string' ? pricing.currency : undefined,
    tools: includes(m.supported_features ?? m.supported_parameters, 'tools'),
    vision: includes(m.input_modalities ?? architecture.input_modalities, 'image'),
  })
}

/** LiteLLM's own details by model name, where its config states them. */
function liteLlmDetails(raw: unknown): [string, Partial<ListedModel>] {
  const info = obj(obj(raw).model_info)
  const flag = (v: unknown) => typeof v === 'boolean' ? v : undefined
  return [String(obj(raw).model_name), {
    contextTokens: count(info.max_input_tokens),
    maxOutputTokens: count(info.max_output_tokens),
    tools: flag(info.supports_function_calling),
    vision: flag(info.supports_vision),
  }]
}

async function getJson(url: string, apiKey: string | undefined): Promise<unknown> {
  // No redirects: the key goes to the provider the admin saved and nowhere else.
  const res = await fetch(url, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
  })
  if (!res.ok) { await res.body?.cancel(); throw new Error(`the provider answered ${res.status}`) }
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  for await (const chunk of res.body ?? []) {
    bytes += chunk.byteLength
    if (bytes > MAX_LIST_BYTES) throw new Error('the list is too large')
    text += decoder.decode(chunk, { stream: true })
  }
  try { return JSON.parse(text + decoder.decode()) } catch { throw new Error('the provider did not answer with JSON') }
}

/** The text models a provider offers, by name. Throws when the provider cannot be asked. */
export async function listProviderModels(provider: CloudProvider): Promise<ListedModel[]> {
  const apiKey = provider.apiKeyEnv ? process.env[provider.apiKeyEnv]?.trim() : undefined
  if (provider.apiKeyEnv && !apiKey) throw new Error(`${provider.apiKeyEnv} is not set`)
  const base = provider.baseURL.replace(/\/+$/, '')
  const [list, info] = await Promise.all([
    getJson(`${base}/models`, apiKey),
    provider.kind === 'local' ? getJson(`${base}/model/info`, apiKey).catch(() => null) : null,
  ])
  const data = obj(list).data
  if (!Array.isArray(data)) throw new Error('the provider did not answer with a model list')
  const infoRows = obj(info).data
  const details = new Map(Array.isArray(infoRows) ? infoRows.map(liteLlmDetails) : [])
  return data
    .map(normalise)
    .filter(m => m !== null)
    .map(m => withoutUnknowns({ ...m, ...withoutUnknowns({ ...details.get(m.model) } as ListedModel) }))
    .sort((a, b) => a.label.localeCompare(b.label))
}
