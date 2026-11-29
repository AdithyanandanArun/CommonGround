import type { CallStep } from '../shared/api'
import type { Language } from '../engine/types'
import { callScripts } from './scripts'

export type IvrResult = {
  step: CallStep
  outcome?: 'acknowledged' | 'objected' | 'declined'
  say: string
  reprompt: boolean
}

export function ivrPrompt(input: {
  step: CallStep
  memberName: string
  language: Language
  decisionText: string
}): string {
  const script = callScripts[input.language]
  if (input.step === 'identity') return script.identity(input.memberName)
  if (input.step === 'decision') return script.decision(input.decisionText)
  return ''
}

export function ivrDigit(input: {
  step: CallStep
  digit: string
  memberName: string
  language: Language
  decisionText: string
}): IvrResult {
  if (input.step === 'done') return { step: 'done', say: '', reprompt: false }

  const script = callScripts[input.language]
  if (input.step === 'identity') {
    if (input.digit === '1') {
      return { step: 'decision', say: script.decision(input.decisionText), reprompt: false }
    }
    if (input.digit === '2') {
      return { step: 'done', outcome: 'declined', say: script.wrongPerson, reprompt: false }
    }
    return { step: 'identity', say: `${script.invalid} ${script.identity(input.memberName)}`, reprompt: true }
  }

  if (input.digit === '1') return { step: 'done', outcome: 'acknowledged', say: script.acknowledged, reprompt: false }
  if (input.digit === '2') return { step: 'done', outcome: 'objected', say: script.objected, reprompt: false }
  return { step: 'decision', say: `${script.invalid} ${script.decision(input.decisionText)}`, reprompt: true }
}
