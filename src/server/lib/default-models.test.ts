/** The admin's default models: they win over env, stay on the local network, and fail back to env. */
import './test-support/test-env.ts'
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { setAppSetting } from './db.ts'
import { CATALOGUE_SETTING, DEFAULT_MODELS_SETTING, saveCatalogue, saveDefaultModels, brokenDefault } from './llm-catalogue.ts'
import { flashTarget, localTurnModels, modelTarget, smallModelInputChars, CHARS_PER_TOKEN } from './llm.ts'
import { resolveTurnModels } from './cloud-models.ts'
import { envOverride } from './test-support/env-override.ts'
import type { CloudModel, CloudProvider, LlmCatalogue } from '../../shared/llm-catalogue.ts'

const provider = (over: Partial<CloudProvider>): CloudProvider =>
  ({ id: 'lan', label: 'LAN', kind: 'local', baseURL: 'http://192.168.1.9:4000/v1', apiKeyEnv: '', currency: 'EUR', monthlyCap: 0, enabled: true, ...over })
const model = (id: string, over: Partial<CloudModel> = {}): CloudModel =>
  ({ id, providerId: 'lan', model: `${id}-name`, label: id, role: 'chat', contextTokens: 65536, maxOutputTokens: 8000, priceIn: 0, priceOut: 0, enabled: true, ...over })

const catalogue = (): LlmCatalogue => ({
  providers: [provider({}), provider({ id: 'cloud', kind: 'cloud', baseURL: 'https://api.example.com/v1', apiKeyEnv: 'DEFTEST_API_KEY' })],
  models: [model('qwen'), model('tiny', { contextTokens: 10_000 }), model('thinker', { role: 'thinking' }), model('off', { enabled: false }), model('remote', { providerId: 'cloud' })],
})

const restoreEnv = envOverride({
  CHAT_BASE_URL: 'http://env/v1', CHAT_MODEL: 'env-chat', CONTEXT_TOKEN_LIMIT: '32768', DEFTEST_API_KEY: 'k',
  SMALL_BASE_URL: '', SMALL_MODEL: '', THINKING_MODEL: '', THINKING_BASE_URL: '', FLASH_MODEL: '',
})
beforeEach(async () => { await saveCatalogue(catalogue()); await saveDefaultModels({}) })
afterAll(async () => { restoreEnv(); await setAppSetting(CATALOGUE_SETTING, ''); await setAppSetting(DEFAULT_MODELS_SETTING, '') })

describe('admin default models', () => {
  test('env until chosen; a choice applies at once, with its own endpoint and context', async () => {
    expect(modelTarget('chat').model).toBe('env-chat')
    await saveDefaultModels({ chat: 'qwen' })
    expect(modelTarget('chat')).toMatchObject({ role: 'chat', model: 'qwen-name', baseURL: 'http://192.168.1.9:4000/v1', contextTokens: 65536 })
    expect(flashTarget().model).toBe('qwen-name')
  })

  test('roles without a model of their own borrow the chosen chat model', async () => {
    await saveDefaultModels({ chat: 'qwen' })
    expect(modelTarget('small')).toMatchObject({ role: 'small', model: 'qwen-name', configured: false })
    expect(localTurnModels().thinking.model).toBe('qwen-name')
  })

  test('a role env configures keeps env\'s model and endpoint', async () => {
    const restore = envOverride({ SMALL_MODEL: 'env-small' })
    try {
      await saveDefaultModels({ chat: 'qwen' })
      expect(modelTarget('small')).toMatchObject({ model: 'env-small', baseURL: 'http://env/v1' })
    } finally { restore() }
  })

  test('helper input follows the chosen small model', async () => {
    await saveDefaultModels({ small: 'tiny' })
    expect(smallModelInputChars()).toBe(Math.floor(10_000 * 0.7 * CHARS_PER_TOKEN))
  })

  test('embeddings never follow the chat default', async () => {
    const before = modelTarget('embed')
    await saveDefaultModels({ chat: 'qwen' })
    expect(modelTarget('embed')).toEqual(before)
  })

  test('a locked turn runs on the chosen local default', async () => {
    await saveDefaultModels({ chat: 'qwen' })
    const { models } = await resolveTurnModels({ userId: 'nobody', focusMode: 'balanced', locked: true, cloudAcknowledged: false })
    expect(models.chat.model).toBe('qwen-name')
  })

  for (const [id, why] of [['remote', 'not on the local network'], ['off', 'not enabled'], ['gone', 'not in the catalogue'], ['thinker', 'thinking only']] as const) {
    test(`falls back to env when the chat default is ${why}`, async () => {
      expect(brokenDefault(catalogue(), { chat: id })).toContain(why)
      await saveDefaultModels({ chat: id })
      expect(modelTarget('chat').model).toBe('env-chat')
    })
  }

  test('a chat-only model is not accepted for thinking', () => {
    expect(brokenDefault(catalogue(), { thinking: 'qwen' })).toContain('chat only')
    expect(brokenDefault(catalogue(), { thinking: 'thinker', small: 'tiny' })).toBeNull()
  })
})
