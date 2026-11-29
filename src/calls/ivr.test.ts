import { describe, expect, it } from 'vitest'
import { ivrDigit, ivrPrompt } from './ivr'

const input = { memberName: 'Ravi', language: 'en' as const, decisionText: 'Meet at six' }

describe('ivrPrompt', () => {
  it('does not expose the decision in an identity prompt', () => {
    expect(ivrPrompt({ ...input, step: 'identity' })).not.toContain(input.decisionText)
  })

  it('returns decision text only at the decision step', () => {
    expect(ivrPrompt({ ...input, step: 'decision' })).toContain(input.decisionText)
    expect(ivrPrompt({ ...input, step: 'done' })).toBe('')
  })
})

describe('ivrDigit', () => {
  it('moves from identity to the decision prompt on 1', () => {
    expect(ivrDigit({ ...input, step: 'identity', digit: '1' })).toEqual({
      step: 'decision', say: ivrPrompt({ ...input, step: 'decision' }), reprompt: false,
    })
  })

  it('ends with declined when identity is rejected with 2', () => {
    const result = ivrDigit({ ...input, step: 'identity', digit: '2' })
    expect(result).toMatchObject({ step: 'done', outcome: 'declined', reprompt: false })
    expect(result.say).not.toContain(input.decisionText)
  })

  it.each([
    ['1', 'acknowledged'],
    ['2', 'objected'],
  ] as const)('records %s at the decision step', (digit, outcome) => {
    expect(ivrDigit({ ...input, step: 'decision', digit })).toMatchObject({ step: 'done', outcome, reprompt: false })
  })

  it.each(['', '0', '3', '#'])('reprompts at the same step for invalid digit %j', (digit) => {
    for (const step of ['identity', 'decision'] as const) {
      const result = ivrDigit({ ...input, step, digit })
      expect(result.step).toBe(step)
      expect(result.reprompt).toBe(true)
      expect(result.say).toContain(input.decisionText === '' ? '' : step === 'identity' ? 'Ravi' : input.decisionText)
      if (step === 'identity') expect(result.say).not.toContain(input.decisionText)
    }
  })

  it('keeps done terminal without an outcome or speech', () => {
    expect(ivrDigit({ ...input, step: 'done', digit: '1' })).toEqual({ step: 'done', say: '', reprompt: false })
  })
})
