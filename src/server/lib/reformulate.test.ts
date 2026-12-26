/** Search queries from a small model: what is kept of its output, and when the user's own words are added. */
import './test-support/test-env.ts'

import { describe, test, expect, afterEach } from 'bun:test'
import { reformulateLLM, reformulateSystem } from './reformulate.ts'
import { startFakeOpenAI } from './test-support/fake-openai.ts'
import { envOverride } from './test-support/env-override.ts'

let model: ReturnType<typeof startFakeOpenAI> | undefined
let restoreEnv: (() => void) | undefined
function reset() { model?.stop(); restoreEnv?.(); restoreEnv = undefined }
afterEach(reset)

function answerWith(text: string, error?: { status: number; message: string }) {
  reset()
  model = startFakeOpenAI([{ text: [text], error }])
  restoreEnv = envOverride({ CHAT_BASE_URL: model.baseURL, CHAT_API_KEY: 'test', CHAT_MODEL: 'fake', SMALL_BASE_URL: model.baseURL, SMALL_API_KEY: 'test', SMALL_MODEL: 'fake' })
}
const user = (content: string) => ({ role: 'user', content })
/** Too long to be searched as it is, so only the model's queries are left. */
const LONG = 'We are planning to renovate the bathroom in our house next spring and want underfloor heating without it costing too much'

describe('the model\'s output', () => {
  test('is split into queries without numbering, repeats, SKIP or sentences', async () => {
    answerWith('1. bathroom renovation cost\n2) Bathroom Renovation Cost\nSKIP\nUnderfloor heating is a system that warms floors.\nunderfloor heating price\n')
    expect(await reformulateLLM([user(LONG)], 'thorough')).toEqual(['bathroom renovation cost', 'underfloor heating price'])
  })

  test('is limited by mode and by what the search budget allows', async () => {
    answerWith('one alpha\ntwo beta\nthree gamma\nfour delta')
    expect(await reformulateLLM([user(LONG)], 'balanced')).toHaveLength(2)
    expect(await reformulateLLM([user(LONG)], 'thorough')).toHaveLength(3)
    expect(await reformulateLLM([user(LONG)], 'thorough', undefined, 1)).toHaveLength(1)
  })

  test('loses a query that breaks a name in two', async () => {
    answerWith('do ge budget\nDOGE staff cuts')
    expect(await reformulateLLM([user(`${LONG}, and what did DOGE do`)], 'balanced')).toEqual(['DOGE staff cuts'])
  })
})

describe('the user\'s own question', () => {
  test('is searched too when it is short and no query covers it', async () => {
    answerWith('dogecoin price')
    expect(await reformulateLLM([user('DOGE government department')], 'balanced')).toEqual(['dogecoin price', 'DOGE government department'])
  })

  test('is left out when a query covers it, or the search budget is tight', async () => {
    answerWith('honey bee anatomy')
    expect(await reformulateLLM([user('What is honey bee anatomy?')], 'balanced')).toEqual(['honey bee anatomy'])
    answerWith('dogecoin price')
    expect(await reformulateLLM([user('DOGE government department')], 'balanced', undefined, 3)).toEqual(['dogecoin price'])
  })

  test('stands in when the model returns only prose', async () => {
    answerWith('RAG stands for retrieval augmented generation.')
    expect(await reformulateLLM([user('RAG chunk sizes')], 'balanced')).toEqual(['RAG chunk sizes'])
  })
})

test('the model is given the previous turn and no more', async () => {
  answerWith('anything else')
  await reformulateLLM([user('oldest question'), { role: 'assistant', content: 'oldest answer' }, user('previous question'), { role: 'assistant', content: 'previous answer' }, user('and now?')], 'balanced')
  const sent = JSON.stringify(model!.requests)
  expect(sent).toContain('previous question')
  expect(sent).toContain('previous answer')
  expect(sent).not.toContain('oldest')
})

test('no question gives no queries, and a failing model is the caller\'s to handle', async () => {
  answerWith('', { status: 400, message: 'down' })
  expect(await reformulateLLM([], 'balanced')).toEqual([])
  expect(model!.callCount).toBe(0)
  await expect(reformulateLLM([user('anything')], 'balanced')).rejects.toThrow()
})

test('the prompt carries the date it is built on', () => {
  expect(reformulateSystem(new Date('2031-05-06T12:00:00Z'))).toContain('2031-05-06')
})
