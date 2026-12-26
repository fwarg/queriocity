/** The context limits form: what is accepted, and the per-model preview. */
import { describe, expect, test } from 'bun:test'
import { useState } from 'react'
import { fireEvent, render, screen, withDom } from '../test-support/render.ts'
import { AdminContextLimits, parseContextLimits, toDrafts } from './AdminContextLimits.tsx'
import { attachmentCut } from './ChatInput.tsx'

withDom()
const page = { scrapeMaxChars: 100_000, minUrlContextChars: 8000 }
const LIMITS = { rss: { sharePercent: 50, ceilingChars: 400_000 }, attachment: { sharePercent: 50, ceilingChars: 0 }, url: { sharePercent: 25, ceilingChars: 40_000 } }

describe('parseContextLimits', () => {
  test('reads back what it was given; an empty ceiling is none', () => {
    expect(toDrafts(LIMITS).attachment.ceiling).toBe('')
    expect(parseContextLimits(toDrafts(LIMITS), page)).toEqual(LIMITS)
  })
  for (const [field, value] of [['share', ''], ['share', '0'], ['share', '101'], ['ceiling', '100'], ['ceiling', '-5'], ['ceiling', '100001']]) {
    test(`names the page limit when its ${field} is "${value}"`, () => {
      const drafts = toDrafts(LIMITS)
      expect(parseContextLimits({ ...drafts, url: { ...drafts.url, [field]: value } }, page)).toContain('Each web page')
    })
  }
})

test('the preview shows what each model gets, and follows the form', () => {
  function Form() {
    const [drafts, setDrafts] = useState(toDrafts(LIMITS))
    return <AdminContextLimits drafts={drafts} onChange={setDrafts} models={[{ label: 'Small', inputChars: 20_000 }, { label: 'Big', inputChars: 3_000_000 }]} page={page} />
  }
  render(<Form />)
  const row = (label: string) => [...screen.getByText(label).closest('tr')?.querySelectorAll('td') ?? []].slice(1).map(td => td.textContent)
  expect(row('Small')).toEqual(['10,000', '10,000', '8,000'])
  expect(row('Big')).toEqual(['400,000', '500,000', '40,000'])
  fireEvent.change(screen.getByLabelText('RSS feeds per monitor run: ceiling'), { target: { value: '' } })
  expect(row('Big')[0]).toBe('1,500,000')
})

test('the composer reports an attachment cut by the ceiling or by the chosen model', () => {
  const content = 'x'.repeat(50_000)
  expect(attachmentCut({ content }, 60_000)).toBeNull()
  expect(attachmentCut({ content })).toBeNull()
  expect(attachmentCut({ content }, 20_000)).toEqual({ shown: 20, total: 50 })
  expect(attachmentCut({ content, totalChars: 90_000 }, 60_000)).toEqual({ shown: 50, total: 90 })
})
