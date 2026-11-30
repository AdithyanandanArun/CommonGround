import {describe,it,expect} from 'vitest'
import {en} from './en'
import {ml} from './ml'
import {hi} from './hi'
import {ta} from './ta'

describe('translated interface coverage', () => {
  for (const [name,strings,script] of [['Malayalam',ml,/[\u0d00-\u0d7f]/],['Hindi',hi,/[\u0900-\u097f]/],['Tamil',ta,/[\u0b80-\u0bff]/]] as const) {
    it(`${name} covers every key and translates the new account/plan surfaces`, () => {
      expect(Object.keys(strings).sort()).toEqual(Object.keys(en).sort())
      for (const key of ['generalSettings','groupSettings','clarifyReply','preferredLanguage','conversationSummary','deleteAccount','resetPassword'] as const) expect(strings[key]).toMatch(script)
    })
  }
})
