import type { Language } from '../engine/types'
import type { IntentKind, Translations } from '../shared/api'

export const phrasebook: Translations[] = [
  {
    en: "Let's book the appointment for Monday.",
    ml: 'തിങ്കളാഴ്ചത്തേക്ക് അപ്പോയിന്റ്മെന്റ് ബുക്ക് ചെയ്യാം.',
    hi: 'चलो सोमवार के लिए अपॉइंटमेंट बुक करें।',
    ta: 'திங்கட்கிழமைக்கான சந்திப்பை பதிவு செய்யலாம்.',
  },
  {
    en: "I'll bring the car on Monday.",
    ml: 'തിങ്കളാഴ്ച ഞാൻ കാർ കൊണ്ടുവരാം.',
    hi: 'मैं सोमवार को कार लेकर आऊँगा।',
    ta: 'திங்கட்கிழமை நான் காரை கொண்டு வருகிறேன்.',
  },
  {
    en: "Let's pick her up at 9 AM.",
    ml: 'രാവിലെ 9 മണിക്ക് അമ്മൂമ്മയെ കൂട്ടിക്കൊണ്ടുപോകാം.',
    hi: 'चलिए उन्हें सुबह 9 बजे लेने चलें।',
    ta: 'காலை 9 மணிக்கு அவரை அழைத்துச் செல்லலாம்.',
  },
  {
    en: "I'll accompany her.",
    ml: 'ഞാൻ അമ്മൂമ്മയുടെ കൂടെ പോകാം.',
    hi: 'मैं उनके साथ जाऊँगा।',
    ta: 'நான் அவருடன் வருகிறேன்.',
  },
  {
    en: "I can't bring the car.",
    ml: 'എനിക്ക് കാർ കൊണ്ടുവരാൻ കഴിയില്ല.',
    hi: 'मैं कार नहीं ला पाऊँगा।',
    ta: 'என்னால் காரை கொண்டு வர முடியாது.',
  },
  {
    en: 'I agree.',
    ml: 'ഞാൻ യോജിക്കുന്നു.',
    hi: 'मैं सहमत हूँ।',
    ta: 'நான் ஒப்புக்கொள்கிறேன்.',
  },
  {
    en: 'I object.',
    ml: 'ഞാൻ എതിർക്കുന്നു.',
    hi: 'मुझे आपत्ति है।',
    ta: 'நான் எதிர்க்கிறேன்.',
  },
  {
    en: 'Who will stay with her at the hospital?',
    ml: 'ആശുപത്രിയിൽ അമ്മൂമ്മയുടെ കൂടെ ആരായിരിക്കും?',
    hi: 'अस्पताल में उनके साथ कौन रहेगा?',
    ta: 'மருத்துவமனையில் அவருடன் யார் இருப்பார்கள்?',
  },
  {
    en: 'She needs a wheelchair.',
    ml: 'അമ്മൂമ്മയ്ക്ക് വീൽചെയർ ആവശ്യമാണ്.',
    hi: 'उन्हें व्हीलचेयर की ज़रूरत है।',
    ta: 'அவருக்கு சக்கர நாற்காலி தேவை.',
  },
  {
    en: "Let's book a taxi for Monday.",
    ml: 'തിങ്കളാഴ്ചത്തേക്ക് ഒരു ടാക്സി ബുക്ക് ചെയ്യാം.',
    hi: 'चलो सोमवार के लिए टैक्सी बुक करें।',
    ta: 'திங்கட்கிழமைக்கு ஒரு டாக்ஸி பதிவு செய்யலாம்.',
  },
]

export type DemoMemberKey = 'daughter' | 'son' | 'uncle' | 'grandmother'

export const demoMembers: {
  key: DemoMemberKey
  name: string
  language: Language
  phone?: string
  callOptIn: boolean
  isAdmin: boolean
}[] = [
  { key: 'daughter', name: 'Meera', language: 'ml', callOptIn: false, isAdmin: true },
  { key: 'son', name: 'Arjun', language: 'en', callOptIn: false, isAdmin: false },
  { key: 'uncle', name: 'Ravi', language: 'hi', callOptIn: false, isAdmin: false },
  { key: 'grandmother', name: 'Ammini', language: 'ml', phone: '+910000000000', callOptIn: true, isAdmin: false },
]

export const demoMessages: {
  key: string
  author: DemoMemberKey
  kind: IntentKind
  language: Language
  text: string
  affects: DemoMemberKey[]
  dependsOn: string[]
  agreedBy: DemoMemberKey[]
}[] = [
  {
    key: 'appointment',
    author: 'daughter',
    kind: 'proposal',
    language: 'ml',
    text: 'തിങ്കളാഴ്ചത്തേക്ക് അപ്പോയിന്റ്മെന്റ് ബുക്ക് ചെയ്യാം.',
    affects: ['grandmother'],
    dependsOn: [],
    agreedBy: ['son', 'uncle'],
  },
  {
    key: 'transport',
    author: 'son',
    kind: 'commitment',
    language: 'en',
    text: "I'll bring the car on Monday.",
    affects: ['son', 'grandmother'],
    dependsOn: ['appointment'],
    agreedBy: ['daughter', 'uncle'],
  },
  {
    key: 'pickup',
    author: 'son',
    kind: 'proposal',
    language: 'en',
    text: "Let's pick her up at 9 AM.",
    affects: ['grandmother', 'son'],
    dependsOn: ['transport'],
    agreedBy: ['daughter', 'uncle'],
  },
  {
    key: 'accompany',
    author: 'uncle',
    kind: 'commitment',
    language: 'hi',
    text: 'मैं उनके साथ जाऊँगा।',
    affects: ['uncle', 'grandmother'],
    dependsOn: ['appointment'],
    agreedBy: ['daughter'],
  },
]

export const samplePhrases: Translations[] = [
  phrasebook[4]!,
  phrasebook[9]!,
  phrasebook[8]!,
]
