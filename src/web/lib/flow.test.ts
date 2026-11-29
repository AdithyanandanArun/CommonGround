import { describe, expect, it } from 'vitest'
import { flowDevice, isDictated } from './flow'

describe('Flow dictation', () => {
  it('recognises the device', () => {
    expect(flowDevice('Mozilla/5.0 (Windows NT 10.0; Win64)', 0)).toBe('windows')
    expect(flowDevice('Mozilla/5.0 (Macintosh; Intel)', 0)).toBe('mac')
    expect(flowDevice('Mozilla/5.0 (Macintosh; Intel)', 5)).toBe('mobile')
    expect(flowDevice('Mozilla/5.0 (Linux; Android 16)', 5)).toBe('mobile')
    expect(flowDevice('Mozilla/5.0 (X11; Linux)', 0)).toBe('other')
  })

  it('tells dictated text from typing', () => {
    expect(isDictated('', 'Yes', 'insertFromPaste')).toBe(true)
    expect(isDictated('', 'ഞാൻ തിങ്കളാഴ്ച വരാം', 'insertText')).toBe(true)
    expect(isDictated('Hell', 'Hello', 'insertText')).toBe(false)
    expect(isDictated('', 'Monday', 'insertReplacementText')).toBe(false)
    expect(isDictated('A longer sentence', '', 'deleteContentBackward')).toBe(false)
  })
})
