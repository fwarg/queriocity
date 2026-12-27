import { z } from 'zod'
import { getAppSettingSync, setAppSetting } from './db.ts'
import type { ModelTarget } from './llm.ts'
import { isLocalEndpoint } from './url-guard.ts'
import { CATALOGUE_ID_RE, DEFAULT_MODEL_ROLES, EMPTY_CATALOGUE, defaultModelProblem, type CloudModel, type CloudProvider, type DefaultModelRole, type DefaultModels, type ExtraBody, type JsonValue, type LlmCatalogue } from '../../shared/llm-catalogue.ts'
import { log } from './log.ts'

export const CATALOGUE_SETTING = 'llm_catalogue'
export const DEFAULT_MODELS_SETTING = 'default_models'

const id = z.string().regex(CATALOGUE_ID_RE, 'only lowercase letters, digits and dashes')
const price = z.number().min(0).max(10_000)

/** A cloud provider must be HTTPS so its key is never sent in clear (HTTP to this machine allowed,
 *  for a local proxy); a local provider is on the admin's own network, where plain HTTP is normal. */
const httpsOrLoopback = (u: string) => /^https:\/\//.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(u)

/** Restricted to *_API_KEY so the catalogue cannot point a provider at the server's other secrets.
 *  Empty is allowed for a local provider only (checked below). */
const apiKeyEnv = z.string().regex(/^([A-Z][A-Z0-9_]{0,63}_API_KEY)?$/, 'an env var name ending in _API_KEY')

/** Fields the request itself sets; an extra may add to a request but never redirect or reshape it. */
const RESERVED_BODY_KEYS = new Set(['model', 'messages', 'stream', 'stream_options', 'tools', 'tool_choice', 'max_tokens', 'max_completion_tokens', 'response_format'])

const jsonValue: z.ZodType<JsonValue> = z.lazy(() => z.union([
  z.string().max(200), z.number(), z.boolean(), z.null(), z.array(jsonValue).max(20), z.record(z.string().max(64), jsonValue),
]))

/** How deeply objects and lists nest; OpenRouter's routing options need two levels. */
const depthOf = (v: JsonValue): number =>
  v !== null && typeof v === 'object' ? 1 + Math.max(0, ...Object.values(v).map(depthOf)) : 0

const extraBody = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), jsonValue)
  .refine(b => Object.keys(b).length <= 10, 'at most 10 fields')
  .refine(b => depthOf(b) <= 4 && JSON.stringify(b).length <= 2000, 'nested at most 3 levels and 2000 characters')
  .refine(b => Object.keys(b).every(k => !RESERVED_BODY_KEYS.has(k)), 'must not set model, messages, tools or output limits')

const providerSchema = z.object({
  id,
  label: z.string().min(1).max(60),
  // Default for catalogues saved before local providers existed.
  kind: z.enum(['cloud', 'local']).default('cloud'),
  baseURL: z.string().url().regex(/^https?:\/\//, 'must be http or https'),
  apiKeyEnv,
  currency: z.string().regex(/^[A-Z]{3}$/, 'a three-letter currency code'),
  monthlyCap: z.number().min(0).max(1_000_000),
  extraBody: extraBody.optional(),
  reportedCostUnit: z.number().positive().max(1).optional(),
  enabled: z.boolean(),
})

const modelSchema = z.object({
  id,
  providerId: id,
  model: z.string().min(1).max(200),
  label: z.string().min(1).max(80),
  role: z.enum(['chat', 'thinking', 'both']),
  contextTokens: z.number().int().min(1024).max(4_000_000),
  maxOutputTokens: z.number().int().min(256).max(500_000),
  priceIn: price,
  priceOut: price,
  extraBody: extraBody.optional(),
  enabled: z.boolean(),
})

const duplicates = (ids: string[]) => ids.filter((x, i) => ids.indexOf(x) !== i)

export const catalogueSchema = z.object({
  providers: z.array(providerSchema).max(20),
  models: z.array(modelSchema).max(200),
}).superRefine((c, ctx) => {
  for (const dup of duplicates(c.providers.map(p => p.id))) ctx.addIssue({ code: 'custom', message: `duplicate provider id "${dup}"` })
  // "Local" switches off every cloud warning, so it must not be usable for a remote endpoint.
  for (const p of c.providers.filter(p => p.kind === 'local' && !isLocalEndpoint(p.baseURL))) {
    ctx.addIssue({ code: 'custom', message: `local provider "${p.id}" must be on this machine or LAN (an IP address or a .lan/.local/.internal name)` })
  }
  for (const p of c.providers.filter(p => p.kind === 'cloud')) {
    if (!httpsOrLoopback(p.baseURL)) ctx.addIssue({ code: 'custom', message: `cloud provider "${p.id}" must use https (http only for localhost)` })
    if (!p.apiKeyEnv) ctx.addIssue({ code: 'custom', message: `cloud provider "${p.id}" needs an API key env var` })
  }
  for (const dup of duplicates(c.models.map(m => m.id))) ctx.addIssue({ code: 'custom', message: `duplicate model id "${dup}"` })
  const known = new Set(c.providers.map(p => p.id))
  for (const m of c.models) {
    if (!known.has(m.providerId)) ctx.addIssue({ code: 'custom', message: `model "${m.id}" names unknown provider "${m.providerId}"` })
  }
})

let parsedCatalogue: { raw: string; catalogue: LlmCatalogue } | undefined

/** The saved catalogue, without awaiting. Parsed again only when the stored text changes: the default
 *  models are looked up here on every model call. */
export function loadCatalogueSync(): LlmCatalogue {
  const raw = getAppSettingSync(CATALOGUE_SETTING, '')
  if (parsedCatalogue?.raw !== raw) parsedCatalogue = { raw, catalogue: parseCatalogue(raw) }
  return parsedCatalogue.catalogue
}

export const loadCatalogue = async (): Promise<LlmCatalogue> => loadCatalogueSync()

/** Empty when nothing is saved or the stored JSON no longer validates. */
function parseCatalogue(raw: string): LlmCatalogue {
  if (!raw) return EMPTY_CATALOGUE
  let json: unknown
  try { json = JSON.parse(raw) } catch { json = null }
  const parsed = catalogueSchema.safeParse(json)
  if (parsed.success) return parsed.data
  log.error(`  [llm-catalogue] stored catalogue is invalid, ignoring it: ${parsed.error.issues.map(i => i.message).join('; ')}`)
  return EMPTY_CATALOGUE
}

export const saveCatalogue = (catalogue: LlmCatalogue) => setAppSetting(CATALOGUE_SETTING, JSON.stringify(catalogue))

export const defaultModelsSchema = z.object({ chat: id.optional(), thinking: id.optional(), small: id.optional() })

/** The admin's default models as saved; whether each can still be used is checked on use. */
export function loadDefaultModels(): DefaultModels {
  const raw = getAppSettingSync(DEFAULT_MODELS_SETTING, '')
  if (!raw) return {}
  try { return defaultModelsSchema.parse(JSON.parse(raw)) } catch { return {} }
}

export const saveDefaultModels = (defaults: DefaultModels) => setAppSetting(DEFAULT_MODELS_SETTING, JSON.stringify(defaults))

/** The first default the catalogue cannot serve, worded for the admin; null when all are fine. */
export function brokenDefault(catalogue: LlmCatalogue, defaults: DefaultModels): string | null {
  for (const role of DEFAULT_MODEL_ROLES) {
    const modelId = defaults[role]
    const problem = modelId && defaultModelProblem(catalogue, role, modelId)
    if (problem) return `"${modelId}" cannot be the default ${role} model: ${problem}`
  }
  return null
}

const warnedDefaults = new Set<string>()

/** The admin's default model for a role; null to use env, also when the chosen one cannot be used. */
export function adminDefaultTarget(role: DefaultModelRole): ModelTarget | null {
  const modelId = loadDefaultModels()[role]
  if (!modelId) return null
  const catalogue = loadCatalogueSync()
  const problem = defaultModelProblem(catalogue, role, modelId)
  const found = problem ? null : cloudTarget(catalogue, modelId)
  if (!found) {
    const warning = `"${modelId}" cannot be the default ${role} model, using env: ${problem ?? 'its API key env var is not set'}`
    if (!warnedDefaults.has(warning)) log.warn(`  [llm-catalogue] ${warning}`)
    warnedDefaults.add(warning)
    return null
  }
  return { ...found, role }
}

/** Whether each env var the catalogue names is set, so the admin sees a missing key before a user does. */
export const keyStatus = (catalogue: LlmCatalogue): Record<string, boolean> =>
  Object.fromEntries(catalogue.providers.filter(p => p.apiKeyEnv).map(p => [p.apiKeyEnv, !!process.env[p.apiKeyEnv]?.trim()]))

/** A model's own extras over its provider's; undefined when neither sets any. */
function mergeExtras(provider?: ExtraBody, model?: ExtraBody): ExtraBody | undefined {
  const merged = { ...provider, ...model }
  return Object.keys(merged).length ? merged : undefined
}

/** A catalogue model as a target the turn can run on; null when unknown or a key it names is unset. */
export function cloudTarget(catalogue: LlmCatalogue, modelId: string): (ModelTarget & { entry: CloudModel; source: CloudProvider }) | null {
  const entry = catalogue.models.find(m => m.id === modelId)
  const provider = entry && catalogue.providers.find(p => p.id === entry.providerId)
  if (!entry || !provider) return null
  const apiKey = provider.apiKeyEnv ? process.env[provider.apiKeyEnv]?.trim() : undefined
  if (provider.apiKeyEnv && !apiKey) return null
  return {
    role: entry.role === 'thinking' ? 'thinking' : 'chat',
    provider: 'openai',
    baseURL: provider.baseURL,
    apiKey,
    extraBody: mergeExtras(provider.extraBody, entry.extraBody),
    maxOutputTokens: entry.maxOutputTokens,
    model: entry.model,
    label: entry.label,
    contextTokens: entry.contextTokens,
    configured: true,
    entry,
    source: provider,
  }
}
