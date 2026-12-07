/** What a Playwright-loaded page may request: the same address rules as the page itself. */
import { describe, expect, test } from 'bun:test'
import { requestVerdict } from './fetch-url.ts'

describe('requestVerdict', () => {
  test('images, media and fonts are dropped unchecked', async () => {
    for (const type of ['image', 'media', 'font']) expect(await requestVerdict('http://127.0.0.1/x', type)).toBe('skip')
  })
  test('scripts and XHR to internal addresses are blocked', async () => {
    for (const url of ['http://127.0.0.1:3000/api', 'http://192.168.1.10/', 'http://169.254.169.254/latest/meta-data', 'http://localhost/x']) {
      expect(await requestVerdict(url, 'xhr')).not.toMatch(/^(allow|skip)$/)
    }
    expect(await requestVerdict('http://10.0.0.5/app.js', 'script')).not.toMatch(/^(allow|skip)$/)
  })
  test('non-http schemes other than data: and blob: are blocked', async () => {
    expect(await requestVerdict('file:///etc/passwd', 'fetch')).toMatch(/scheme/)
    expect(await requestVerdict('data:text/css,body{}', 'stylesheet')).toBe('allow')
  })
  test('a public address is allowed', async () => {
    expect(await requestVerdict('http://93.184.216.34/style.css', 'stylesheet')).toBe('allow')
  })
})
