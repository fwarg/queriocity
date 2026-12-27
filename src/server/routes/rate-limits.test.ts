/** The expensive history and monitor endpoints are per-user rate limited, including the
 *  background-indexing and background-run triggers that otherwise cost model/browser time. */
import '../lib/test-support/test-env.ts'

import { describe, expect, test, beforeAll } from 'bun:test'
import { Hono } from 'hono'
import { historyRouter } from './history.ts'
import { monitorsRouter } from './monitors.ts'
import { seedUser, sendAs, type Send } from '../lib/test-support/test-user.ts'
import { config } from '../lib/config.ts'

const historyApp = new Hono().route('/history', historyRouter)
const monitorsApp = new Hono().route('/monitors', monitorsRouter)
let historySend: Send, historyRecreateSend: Send, monitorSend: Send

beforeAll(async () => {
  historySend = sendAs(historyApp, await seedUser('rl-history-patch'))
  historyRecreateSend = sendAs(historyApp, await seedUser('rl-history-recreate'))
  monitorSend = sendAs(monitorsApp, await seedUser('rl-monitor-run'))
})

/** Sends `limit` allowed requests, then asserts the next is throttled. */
async function exhaust(send: Send, method: string, path: string, body: unknown, limit: number) {
  if (limit <= 0) return
  for (let i = 0; i < limit; i++) {
    expect((await send(method, path, body)).status).not.toBe(429)
  }
  expect((await send(method, path, body)).status).toBe(429)
}

describe('rate limits on history and monitors', () => {
  test('history PATCH is limited per user', async () => {
    await exhaust(historySend, 'PATCH', '/history/missing-chat', {}, config.rateLimitSuggestPerMin)
  })

  test('history recreate-memories is limited per user', async () => {
    await exhaust(historyRecreateSend, 'POST', '/history/missing-chat/recreate-memories', undefined, config.rateLimitSuggestPerMin)
  })

  test('monitor run-now is limited per user', async () => {
    await exhaust(monitorSend, 'POST', '/monitors/missing-monitor/run', undefined, config.rateLimitChatPerMin)
  })
})
