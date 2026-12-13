import { describe, expect, test } from 'bun:test'
import { isOwnImageUrl } from './image-download.ts'

describe('isOwnImageUrl', () => {
  test('own paths, data: and blob: are shown', () => {
    for (const u of ['/images/u1/a.png', 'data:image/png;base64,AA', 'blob:http://x/1']) expect(isOwnImageUrl(u)).toBe(true)
  })
  test('remote and protocol-relative URLs are not', () => {
    for (const u of ['https://evil.example/x.png?d=secret', 'http://x/y.png', '//evil.example/x.png', '/\\evil.example/x.png', 'javascript:alert(1)', 'data:text/html,x', 'images/a.png']) {
      expect(isOwnImageUrl(u)).toBe(false)
    }
  })
})
