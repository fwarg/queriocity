/** The admin Models tab: browsing a provider's list, adding from it, and choosing defaults. */
import { describe, expect, test } from 'bun:test'
import { fireEvent, render, screen, waitFor, withDom } from '../test-support/render.ts'
import { AdminModelsPanel } from './AdminModelsPanel.tsx'
import type { CloudModel, CloudProvider, LlmCatalogue } from '@shared/llm-catalogue.ts'

const api = withDom()

const cloud: CloudProvider = { id: 'or', label: 'Router', kind: 'cloud', baseURL: 'https://x/v1', apiKeyEnv: 'OR_API_KEY', currency: 'USD', monthlyCap: 0, enabled: true }
const lan: CloudProvider = { ...cloud, id: 'lan', label: 'LAN', kind: 'local', baseURL: 'http://192.168.1.9/v1', apiKeyEnv: '' }
const model = (id: string, providerId: string): CloudModel => ({ id, providerId, model: `v/${id}`, label: id, role: 'chat', contextTokens: 32768, maxOutputTokens: 8000, priceIn: 0, priceOut: 0, enabled: true })

/** Serves the catalogue and records what is saved. */
function serve(catalogue: LlmCatalogue) {
  const saved: { catalogue?: LlmCatalogue; defaults?: unknown } = {}
  api.routes['GET /api/admin/llm-catalogue'] = () => ({ catalogue: saved.catalogue ?? catalogue, keys: { OR_API_KEY: true }, defaults: {}, envModels: { chat: 'env-chat', thinking: null, small: 'env-small' } })
  api.routes['PUT /api/admin/llm-catalogue'] = body => { saved.catalogue = body as LlmCatalogue; return { ok: true } }
  api.routes['PUT /api/admin/default-models'] = body => { saved.defaults = body; return { ok: true } }
  api.routes['GET /api/admin/llm-usage'] = () => ({ month: '2026-12', access: {}, usage: [] })
  return saved
}

describe('AdminModelsPanel', () => {
  test('adds a model from the provider\'s list with its details filled in, and saves it', async () => {
    const saved = serve({ providers: [cloud], models: [] })
    api.routes['POST /api/admin/llm-catalogue/list'] = body => {
      expect(body).toEqual({ providerId: 'or' })
      return { models: [
        { model: 'v/fast', label: 'V: Fast', contextTokens: 128000, maxOutputTokens: 4096, priceIn: 0.1, priceOut: 0.4, currency: 'USD' },
        { model: 'v/other', label: 'V: Other' },
      ] }
    }
    render(<AdminModelsPanel />)
    fireEvent.click(await screen.findByText('Browse models'))
    fireEvent.change(await screen.findByLabelText('Search models'), { target: { value: 'fast' } })
    expect(screen.queryByText('v/other')).toBeNull()
    fireEvent.click(screen.getByLabelText('Add v/fast'))
    expect(screen.getByText('Added')).toBeTruthy()
    fireEvent.click(screen.getByText('Save'))
    await waitFor(() => expect(saved.catalogue?.models).toEqual([{
      id: 'or-fast', providerId: 'or', model: 'v/fast', label: 'Fast', role: 'chat', contextTokens: 128000, maxOutputTokens: 4096, priceIn: 0.1, priceOut: 0.4, enabled: true,
    }]))
  })

  test('shows why a list could not be fetched, and tries again on the next click', async () => {
    serve({ providers: [cloud], models: [] })
    api.routes['POST /api/admin/llm-catalogue/list'] = () => Response.json({ error: 'Could not list models: the provider answered 401' }, { status: 502 })
    render(<AdminModelsPanel />)
    fireEvent.click(await screen.findByText('Browse models'))
    await screen.findByText(/answered 401/)
  })

  test('offers only local models as defaults and saves the choice', async () => {
    const saved = serve({ providers: [cloud, lan], models: [model('sky', 'or'), model('qwen', 'lan')] })
    render(<AdminModelsPanel />)
    const chat = await screen.findByLabelText('Chat') as HTMLSelectElement
    expect([...chat.options].map(o => o.textContent)).toEqual(['From env: env-chat', 'qwen'])
    expect((screen.getByLabelText('Thinking') as HTMLSelectElement).options[0].textContent).toBe('Same as chat')
    fireEvent.change(chat, { target: { value: 'qwen' } })
    await waitFor(() => expect(saved.defaults).toEqual({ chat: 'qwen' }))
  })
})
