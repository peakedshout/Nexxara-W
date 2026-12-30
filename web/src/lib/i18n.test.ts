import { describe, expect, it } from 'vitest'
import { bi } from './i18n'

describe('i18n helper', () => {
  it('selects zh or en text deterministically', () => {
    expect(bi('zh', '中文', 'English')).toBe('中文')
    expect(bi('en', '中文', 'English')).toBe('English')
  })
})
