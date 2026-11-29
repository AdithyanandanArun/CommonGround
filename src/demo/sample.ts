import type { IntentKind, Language } from '../shared/api'
import data from './sample.json'

export type SampleGroup = {
  groupName: string
  members: {
    key: string
    name: string
    language: Language
    phone?: string
    callOptIn: boolean
    isAdmin: boolean
  }[]
  messages: {
    key: string
    author: string
    kind: IntentKind
    language: Language
    text: Record<Language, string>
    affects: string[]
    dependsOn: string[]
    agreedBy: string[]
  }[]
}

export const sampleGroup = data as SampleGroup
