/** Choosing the model a monitor runs on. */
import { expect, test } from 'bun:test'
import { fireEvent, render, screen, waitFor, withDom } from '../test-support/render.ts'
import { MonitorModelField } from './MonitorModelField.tsx'
import type { PickableModel } from '@shared/llm-catalogue.ts'

const api = withDom()
const model = (id: string, over: Partial<PickableModel> = {}): PickableModel =>
  ({ id, label: id, role: 'chat', providerId: 'p', providerLabel: 'Router', kind: 'cloud', allowedWhenLocked: false, budgetChars: 1000, ...over })
const none = { model: 'm', budgetChars: 1 }

function show(value: string | null, consent: boolean, models = [model('sky'), model('lan', { kind: 'local' }), model('deep', { role: 'thinking' })]) {
  api.routes['GET /api/chat/models'] = () => ({ models, defaults: { flash: none, chat: none, thinking: none } })
  const chosen: Array<string | null> = []
  render(<MonitorModelField value={value} onChange={id => chosen.push(id)} isGlobal={false} cloudConsent={async () => consent} />)
  return chosen
}

test('offers the chat models the owner may pick, and says when a run is paid for', async () => {
  show('sky', true)
  const select = await screen.findByLabelText('Model') as HTMLSelectElement
  expect([...select.options].map(o => o.textContent)).toEqual(['Default model', 'sky (Router)', 'lan'])
  screen.getByText(/spends your monthly budget/)
})

test('a cloud model is chosen only with consent; a local one needs none', async () => {
  const chosen = show(null, false)
  const select = await screen.findByLabelText('Model')
  fireEvent.change(select, { target: { value: 'sky' } })
  fireEvent.change(select, { target: { value: 'lan' } })
  await waitFor(() => expect(chosen).toEqual(['lan']))
})

test('a model no longer offered stays visible instead of looking like the default', async () => {
  show('gone', true, [])
  expect((await screen.findByLabelText('Model') as HTMLSelectElement).selectedOptions[0].textContent).toContain('gone (not available')
})
