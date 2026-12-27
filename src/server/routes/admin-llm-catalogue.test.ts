/** Admin LLM catalogue: validation on save, round trip, key status, and the per-model test probe. */

// Must precede the imports below — they reach lib/auth.ts and lib/db.ts, which read env at load.
import '../lib/test-support/test-env.ts'

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { Hono } from 'hono'
import { db, users, setAppSetting } from '../lib/db.ts'
import { adminRouter } from './admin.ts'
import { signToken, AUTH_COOKIE } from '../lib/auth.ts'
import { CATALOGUE_SETTING, DEFAULT_MODELS_SETTING, loadCatalogue, loadDefaultModels } from '../lib/llm-catalogue.ts'
import { userSpend, getLlmAccess } from '../lib/llm-usage.ts'
import { startFakeOpenAI } from '../lib/test-support/fake-openai.ts'
import { envOverride } from '../lib/test-support/env-override.ts'
import type { LlmCatalogue } from '../../shared/llm-catalogue.ts'

const app = new Hono().route('/admin', adminRouter)
let cookie = ''
let fake: ReturnType<typeof startFakeOpenAI>
let restoreEnv: () => void

beforeAll(async () => {
  const now = new Date()
  await db.insert(users).values({
    id: 'llm-admin', email: 'llm-admin@example.com', name: null, role: 'admin',
    settings: '{}', tokenVersion: 0, createdAt: now, updatedAt: now,
  })
  cookie = `${AUTH_COOKIE}=${await signToken({ userId: 'llm-admin', email: 'llm-admin@example.com', role: 'admin', tokenVersion: 0 })}`
  fake = startFakeOpenAI([{ text: ['OK'], usage: { prompt_tokens: 100, completion_tokens: 10 } }])
  restoreEnv = envOverride({ TESTCLOUD_API_KEY: 'secret', MISSING_API_KEY: '' })
})

// The in-memory database is shared by every test file.
afterAll(async () => { fake.stop(); restoreEnv(); await setAppSetting(CATALOGUE_SETTING, ''); await setAppSetting(DEFAULT_MODELS_SETTING, '') })

const request = (method: string, path: string, body?: unknown) => app.request(`/admin${path}`, {
  method,
  headers: { Cookie: cookie, 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

function catalogue(): LlmCatalogue {
  return {
    providers: [
      { id: 'cloud', label: 'Test cloud', kind: 'cloud', baseURL: fake.baseURL, apiKeyEnv: 'TESTCLOUD_API_KEY', currency: 'EUR', monthlyCap: 20, enabled: true },
      { id: 'nokey', label: 'No key', kind: 'cloud', baseURL: 'https://api.example.com/v1', apiKeyEnv: 'MISSING_API_KEY', currency: 'USD', monthlyCap: 0, enabled: true },
    ],
    models: [
      { id: 'big', providerId: 'cloud', model: 'vendor/big', label: 'Big', role: 'both', contextTokens: 128000, maxOutputTokens: 8000, priceIn: 3, priceOut: 15, enabled: true },
      { id: 'orphan-key', providerId: 'nokey', model: 'm', label: 'M', role: 'chat', contextTokens: 8192, maxOutputTokens: 2000, priceIn: 0.1, priceOut: 0.2, enabled: true },
    ],
  }
}

describe('admin LLM catalogue', () => {
  test('is empty until saved', async () => {
    const res = await (await request('GET', '/llm-catalogue')).json()
    expect(res.catalogue).toEqual({ providers: [], models: [] })
  })

  test('saves, reads back, and reports which keys are set', async () => {
    expect((await request('PUT', '/llm-catalogue', catalogue())).status).toBe(200)
    const res = await (await request('GET', '/llm-catalogue')).json()
    expect(res.catalogue).toEqual(catalogue())
    expect(res.keys).toEqual({ TESTCLOUD_API_KEY: true, MISSING_API_KEY: false })
  })

  test.each([
    ['a model of an unknown provider', (c: LlmCatalogue) => { c.models[0].providerId = 'ghost' }],
    ['duplicate model ids', (c: LlmCatalogue) => { c.models[1].id = 'big' }],
    ['plain http to a remote host', (c: LlmCatalogue) => { c.providers[1].baseURL = 'http://api.example.com/v1' }],
    // A provider naming another secret would send it as a bearer token to its base URL.
    ['a key env var not ending in _API_KEY', (c: LlmCatalogue) => { c.providers[0].apiKeyEnv = 'JWT_SECRET' }],
    ['an unknown role', (c: LlmCatalogue) => { (c.models[0] as { role: string }).role = 'small' }],
    ['a cloud provider without a key env var', (c: LlmCatalogue) => { c.providers[0].apiKeyEnv = '' }],
    ['a local provider at a remote address', (c: LlmCatalogue) => { c.providers.push({ ...c.providers[1], id: 'fake-local', kind: 'local', apiKeyEnv: '', baseURL: 'https://api.example.com/v1' }) }],
    ['a cloud provider on plain http to the LAN', (c: LlmCatalogue) => { c.providers[1].baseURL = 'http://192.168.1.20:8000/v1' }],
    ['a model extra that overrides the model', (c: LlmCatalogue) => { c.models[0].extraBody = { model: 'other' } }],
    // An extra may add to a request, never redirect it to another model.
    ['an extra request field that overrides the model', (c: LlmCatalogue) => { c.providers[0].extraBody = { model: 'other' } }],
  ])('rejects %s and keeps the saved catalogue', async (_, mutate) => {
    const bad = catalogue()
    mutate(bad)
    expect((await request('PUT', '/llm-catalogue', bad)).status).toBe(400)
    expect(await loadCatalogue()).toEqual(catalogue())
  })

  test('probes a saved model through its provider with the key from env', async () => {
    const res = await (await request('POST', '/llm-catalogue/test', { modelId: 'big' })).json()
    expect(res).toMatchObject({ ok: true, info: 'OK' })
    const sent = fake.requests.at(-1) as { model: string }
    expect(sent.model).toBe('vendor/big')
    // Paid for like any call: 100 × 3 + 10 × 15 per million, on the admin who ran it.
    expect(userSpend('llm-admin', 'cloud')).toBeCloseTo(0.00045)
  })

  test('refuses to probe a model whose key is not set', async () => {
    const res = await (await request('POST', '/llm-catalogue/test', { modelId: 'orphan-key' })).json()
    expect(res.ok).toBe(false)
    expect(res.info).toContain('API key')
  })

  test('lists a saved provider\'s models, and refuses one that is not saved or has no key', async () => {
    const list = (providerId: string) => request('POST', '/llm-catalogue/list', { providerId })
    expect((await list('unsaved')).status).toBe(404)
    const noKey = await list('nokey')
    expect(noKey.status).toBe(502)
    expect((await noKey.json()).error).toContain('MISSING_API_KEY is not set')
  })

  test('grants cloud access per provider and lists it with this month\'s usage', async () => {
    const put = (body: unknown) => request('PUT', '/users/llm-admin/llm-access', body)
    expect((await put({ cloudEnabled: true, budgets: { ghost: 5 } })).status).toBe(400)
    expect((await request('PUT', '/users/nobody/llm-access', { cloudEnabled: true, budgets: {} })).status).toBe(404)
    expect((await put({ cloudEnabled: true, budgets: { cloud: 5 } })).status).toBe(200)
    expect(getLlmAccess('llm-admin')).toEqual({ cloudEnabled: true, budgets: { cloud: 5 } })
    const res = await (await request('GET', '/llm-usage')).json()
    expect(res.access['llm-admin']).toEqual({ cloudEnabled: true, budgets: { cloud: 5 } })
    expect(res.usage.some((r: { userId: string; providerId: string }) => r.userId === 'llm-admin' && r.providerId === 'cloud')).toBe(true)
  })

  test('accepts lists in extra request fields, on a provider and on a model', async () => {
    const c = catalogue()
    c.providers[0].extraBody = { preference: 'cost', eu_native: true, allow_zero_data_retention: true }
    c.models[0].extraBody = { allowed_providers: ['host-a', 'host-b'], provider_order: 'custom' }
    expect((await request('PUT', '/llm-catalogue', c)).status).toBe(200)
    expect((await loadCatalogue()).models[0].extraBody).toEqual({ allowed_providers: ['host-a', 'host-b'], provider_order: 'custom' })
    expect((await request('PUT', '/llm-catalogue', catalogue())).status).toBe(200)
  })

  test('accepts nested extra fields, as OpenRouter\'s routing options need, within limits', async () => {
    const c = catalogue()
    c.providers[0].extraBody = { provider: { data_collection: 'deny', zdr: true, order: ['a', 'b'] } }
    expect((await request('PUT', '/llm-catalogue', c)).status).toBe(200)
    expect((await loadCatalogue()).providers[0].extraBody).toEqual({ provider: { data_collection: 'deny', zdr: true, order: ['a', 'b'] } })
    c.providers[0].extraBody = { a: { b: { c: { d: { e: 1 } } } } }
    expect((await request('PUT', '/llm-catalogue', c)).status).toBe(400)
    expect((await request('PUT', '/llm-catalogue', catalogue())).status).toBe(200)
  })

  test('accepts a local provider on plain http without a key', async () => {
    const c = catalogue()
    c.providers.push({ id: 'lan', label: 'LAN', kind: 'local', baseURL: 'http://192.168.1.20:8000/v1', apiKeyEnv: '', currency: 'EUR', monthlyCap: 0, enabled: true })
    expect((await request('PUT', '/llm-catalogue', c)).status).toBe(200)
    expect((await loadCatalogue()).providers.at(-1)?.kind).toBe('local')
    expect((await request('PUT', '/llm-catalogue', catalogue())).status).toBe(200)
  })

  test('sets a local default model, refuses a cloud one, and keeps the catalogue from dropping it', async () => {
    const c = catalogue()
    c.providers.push({ id: 'lan', label: 'LAN', kind: 'local', baseURL: 'http://192.168.1.20:8000/v1', apiKeyEnv: '', currency: 'EUR', monthlyCap: 0, enabled: true })
    c.models.push({ ...c.models[0], id: 'lan-model', providerId: 'lan', role: 'chat' })
    expect((await request('PUT', '/llm-catalogue', c)).status).toBe(200)
    expect((await request('PUT', '/default-models', { chat: 'big' })).status).toBe(400)
    expect((await request('PUT', '/default-models', { chat: 'lan-model' })).status).toBe(200)
    expect((await (await request('GET', '/llm-catalogue')).json()).defaults).toEqual({ chat: 'lan-model' })

    const dropped = await request('PUT', '/llm-catalogue', catalogue())
    expect(dropped.status).toBe(409)
    expect((await dropped.json()).error).toContain('lan-model')
    expect(await loadCatalogue()).toEqual(c)

    expect((await request('PUT', '/default-models', {})).status).toBe(200)
    expect(loadDefaultModels()).toEqual({})
    expect((await request('PUT', '/llm-catalogue', catalogue())).status).toBe(200)
  })

  test('reads a catalogue saved before provider kinds existed as cloud', async () => {
    const c = catalogue() as { providers: Array<Partial<LlmCatalogue['providers'][number]>> }
    for (const p of c.providers) delete p.kind
    await setAppSetting(CATALOGUE_SETTING, JSON.stringify(c))
    expect((await loadCatalogue()).providers.map(p => p.kind)).toEqual(['cloud', 'cloud'])
  })

  test('ignores a stored catalogue that no longer validates', async () => {
    await setAppSetting(CATALOGUE_SETTING, '{"providers":[{"id":"x"}],"models":[]}')
    expect(await loadCatalogue()).toEqual({ providers: [], models: [] })
  })
})
