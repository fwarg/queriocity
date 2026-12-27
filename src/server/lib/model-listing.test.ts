/** Provider model lists: each known shape, what is left out, and that the key only goes where it should. */
import { afterEach, describe, expect, test } from 'bun:test'
import { listProviderModels } from './model-listing.ts'
import { envOverride } from './test-support/env-override.ts'
import type { CloudProvider } from '../../shared/llm-catalogue.ts'

const cleanups: Array<() => void> = []
afterEach(() => { for (const fn of cleanups.splice(0)) fn() })

/** A provider serving `routes` by path; the headers of each request are recorded. */
function provider(routes: Record<string, unknown>, over: Partial<CloudProvider> = {}) {
  const auth: Array<string | null> = []
  const server = Bun.serve({
    port: 0,
    fetch: req => {
      auth.push(req.headers.get('authorization'))
      const answer = routes[new URL(req.url).pathname]
      if (answer === undefined) return new Response('no', { status: 404 })
      return answer instanceof Response ? answer : Response.json(answer)
    },
  })
  cleanups.push(() => server.stop(true), envOverride({ LISTING_API_KEY: 'secret' }))
  const p: CloudProvider = { id: 'p', label: 'P', kind: 'cloud', baseURL: `http://127.0.0.1:${server.port}/v1`, apiKeyEnv: 'LISTING_API_KEY', currency: 'EUR', monthlyCap: 0, enabled: true, ...over }
  return { p, auth }
}

describe('listProviderModels', () => {
  test('reads OpenRouter: per-token USD prices become per million', async () => {
    const { p, auth } = provider({ '/v1/models': { data: [{
      id: 'vendor/flash', name: 'Vendor: Flash', context_length: 1048576,
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      pricing: { prompt: '0.0000003', completion: '0.0000012' },
      top_provider: { max_completion_tokens: 65536 }, supported_parameters: ['tools', 'top_p'],
    }] } })
    expect(await listProviderModels(p)).toEqual([{
      model: 'vendor/flash', label: 'Vendor: Flash', contextTokens: 1048576, maxOutputTokens: 65536,
      priceIn: 0.3, priceOut: 1.2, currency: 'USD', tools: true, vision: true,
    }])
    expect(auth).toEqual(['Bearer secret'])
  })

  test('reads Cortecs: prices are already per million, in the stated currency', async () => {
    const { p } = provider({ '/v1/models': { data: [{
      id: 'glm:latest', context_size: 203000, max_output_tokens: 131072,
      pricing: { currency: 'EUR', input_token: 0.095, output_token: 0.334 },
      input_modalities: ['text'], output_modalities: ['text'], supported_features: ['reasoning'],
    }] } })
    expect(await listProviderModels(p)).toEqual([{
      model: 'glm:latest', label: 'glm:latest', contextTokens: 203000, maxOutputTokens: 131072,
      priceIn: 0.095, priceOut: 0.334, currency: 'EUR', tools: false, vision: false,
    }])
  })

  test('a bare list gives names only, and image models and variable prices are not passed off as known', async () => {
    const { p } = provider({ '/v1/models': { data: [
      { id: 'plain' }, { id: 'draw', output_modalities: ['image'] }, { object: 'model' },
      { id: 'auto', pricing: { prompt: '-1', completion: '-1' } },
    ] } })
    expect(await listProviderModels(p)).toEqual([{ model: 'auto', label: 'auto', currency: 'USD' }, { model: 'plain', label: 'plain' }])
  })

  test('a local LiteLLM adds the limits its config states', async () => {
    const { p } = provider({
      '/v1/models': { data: [{ id: 'qwen' }, { id: 'other' }] },
      '/v1/model/info': { data: [{ model_name: 'qwen', model_info: { max_input_tokens: 32768, max_output_tokens: null, supports_vision: true } }] },
    }, { kind: 'local' })
    expect(await listProviderModels(p)).toEqual([{ model: 'other', label: 'other' }, { model: 'qwen', label: 'qwen', contextTokens: 32768, vision: true }])
  })

  test('a local server without /model/info still lists', async () => {
    const { p, auth } = provider({ '/v1/models': { data: [{ id: 'm', max_model_len: 16384 }] } }, { kind: 'local', apiKeyEnv: '' })
    expect(await listProviderModels(p)).toEqual([{ model: 'm', label: 'm', contextTokens: 16384 }])
    expect(auth).toEqual([null, null])
  })

  for (const [name, answer, message] of [
    ['an error status', () => new Response('no', { status: 401 }), '401'],
    ['something other than JSON', () => new Response('<html>'), 'JSON'],
    ['JSON that is no list', () => Response.json({ ok: true }), 'model list'],
    ['a redirect', () => Response.redirect('http://127.0.0.1:1/elsewhere'), ''],
  ] as const) {
    test(`fails on ${name}`, async () => {
      const { p } = provider({ '/v1/models': answer() })
      await expect(listProviderModels(p)).rejects.toThrow(message)
    })
  }

  test('does not ask without the key it names', async () => {
    const { p, auth } = provider({ '/v1/models': { data: [] } }, { apiKeyEnv: 'UNSET_LISTING_API_KEY' })
    await expect(listProviderModels(p)).rejects.toThrow('UNSET_LISTING_API_KEY is not set')
    expect(auth).toEqual([])
  })
})
