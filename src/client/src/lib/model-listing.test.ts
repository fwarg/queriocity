/** Catalogue entries made from a provider's list. */
import { describe, expect, test } from 'bun:test'
import { entryFor, idFor, listingUpdate } from './model-listing.ts'
import { CATALOGUE_ID_RE, type CloudProvider, type ListedModel } from '@shared/llm-catalogue.ts'

const provider: CloudProvider = { id: 'openrouter', label: 'OpenRouter', kind: 'cloud', baseURL: 'https://x/v1', apiKeyEnv: 'X_API_KEY', currency: 'USD', monthlyCap: 0, enabled: true }
const listed: ListedModel = { model: 'vendor/flash-4.1:free', label: 'Vendor: Flash 4.1', contextTokens: 1_048_576, maxOutputTokens: 65_536, priceIn: 0.3, priceOut: 1.2, currency: 'USD' }

describe('entryFor', () => {
  test('fills in everything listed, with limits held to a sensible start', () => {
    expect(entryFor(listed, provider, [])).toEqual({
      id: 'openrouter-flash-4-1-free', providerId: 'openrouter', model: 'vendor/flash-4.1:free', label: 'Flash 4.1', role: 'chat',
      contextTokens: 256_000, maxOutputTokens: 8000, priceIn: 0.3, priceOut: 1.2, enabled: true,
    })
  })
  test('takes smaller listed limits as they are', () => {
    expect(entryFor({ ...listed, contextTokens: 16_384, maxOutputTokens: 4096 }, provider, [])).toMatchObject({ contextTokens: 16_384, maxOutputTokens: 4096 })
  })
  test('leaves the price out when it is in another currency', () => {
    expect(entryFor({ ...listed, currency: 'EUR' }, provider, [])).toMatchObject({ priceIn: 0, priceOut: 0 })
  })
})

test('ids are valid and unique however long or odd the name', () => {
  const long = idFor('openrouter', 'v/' + 'very-long-name-'.repeat(6), [])
  expect(long).toMatch(CATALOGUE_ID_RE)
  expect(idFor('openrouter', 'v/' + 'very-long-name-'.repeat(6), [long])).toBe(`${long}-2`)
  expect(idFor('', '模型', [])).toBe('model')
})

test('an update covers prices and limits above the listed ones, not a lower limit the admin chose', () => {
  const entry = entryFor(listed, provider, [])
  expect(listingUpdate(entry, listed, provider)).toBeNull()
  expect(listingUpdate({ ...entry, priceIn: 0, priceOut: 0 }, listed, provider)).toEqual({ priceIn: 0.3, priceOut: 1.2 })
  expect(listingUpdate({ ...entry, contextTokens: 2_000_000 }, listed, provider)).toEqual({ contextTokens: 1_048_576 })
})
