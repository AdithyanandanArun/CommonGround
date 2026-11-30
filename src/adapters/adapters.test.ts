import { describe, expect, it } from 'vitest'
import { interpretWithRules, type InterpretInput } from './interpreter'
import { validateSuggestion, validateTranslations } from './llm'
import { translate } from './translate'
import { transcribeWithWispr } from './wispr'

const baseInput: InterpretInput = {
  text: '',
  language: 'en',
  speakerId: 'son',
  members: [
    { id: 'daughter', name: 'Meera' },
    { id: 'son', name: 'Arjun' },
    { id: 'grandmother', name: 'Ammini' },
  ],
  decisions: [
    {
      id: 'transport',
      text: "I'll bring the car on Monday.",
      translations: {
        en: "I'll bring the car on Monday.",
        ml: 'തിങ്കളാഴ്ച ഞാൻ കാർ കൊണ്ടുവരാം.',
        hi: 'मैं सोमवार को कार लेकर आऊँगा।',
        ta: 'திங்கட்கிழமை நான் காரை கொண்டு வருகிறேன்.',
      },
      status: 'agreed',
      affectedMemberIds: ['son', 'grandmother'],
    },
    {
      id: 'pickup',
      text: "Let's pick her up at 9 AM.",
      translations: {},
      status: 'open',
      affectedMemberIds: ['son', 'grandmother'],
    },
  ],
}

describe('rule interpreter', () => {
  it.each([
    ['en', "I can't bring the car."],
    ['ml', 'എനിക്ക് കാർ കൊണ്ടുവരാൻ കഴിയില്ല.'],
    ['hi', 'मैं कार नहीं ला पाऊँगा।'],
    ['ta', 'என்னால் காரை கொண்டு வர முடியாது.'],
  ] as const)('recognizes a %s transport change', (language, text) => {
    const result = interpretWithRules({ ...baseInput, language, text })
    expect(result.kind).toBe('change')
    expect(result.targetDecisionId).toBe('transport')
  })

  it.each([
    ['en', "I'll bring the car on Monday.", 'commitment'],
    ['en', 'I will bring the car on Monday.', 'commitment'],
    ['ml', 'ഞാൻ അവളുടെ കൂടെ പോകാം.', 'commitment'],
    ['hi', 'मैं उसके साथ जाऊँगा।', 'commitment'],
    ['ta', 'நான் அவளுடன் வருகிறேன்.', 'commitment'],
    ['en', 'Who will stay with her?', 'question'],
    ['ml', 'അവളുടെ കൂടെ ആരായിരിക്കും?', 'question'],
    ['hi', 'उसके साथ कौन रहेगा?', 'question'],
    ['ta', 'அவளுடன் யார் இருப்பார்கள்?', 'question'],
  ] as const)('classifies %s speech', (language, text, kind) => {
    expect(interpretWithRules({ ...baseInput, language, text }).kind).toBe(kind)
  })

  it.each([
    ['en', 'I agree.', 'agree'],
    ['ml', 'ഞാൻ യോജിക്കുന്നു.', 'agree'],
    ['hi', 'मैं सहमत हूँ।', 'agree'],
    ['ta', 'நான் ஒப்புக்கொள்கிறேன்.', 'agree'],
    ['en', 'I object.', 'object'],
    ['ml', 'ഞാൻ എതിർക്കുന്നു.', 'object'],
    ['hi', 'मुझे आपत्ति है।', 'object'],
    ['ta', 'நான் எதிர்க்கிறேன்.', 'object'],
    ['en', 'She needs a wheelchair.', 'constraint'],
    ['ml', 'അവൾക്ക് വീൽചെയർ ആവശ്യമാണ്.', 'constraint'],
    ['hi', 'उसे व्हीलचेयर की ज़रूरत है।', 'constraint'],
    ['ta', 'அவளுக்கு சக்கர நாற்காலி தேவை.', 'constraint'],
    ['en', "Let's book a taxi for Monday.", 'proposal'],
    ['ml', 'തിങ്കളാഴ്ചത്തേക്ക് ഒരു ടാക്സി ബുക്ക് ചെയ്യാം.', 'proposal'],
    ['hi', 'चलो सोमवार के लिए टैक्सी बुक करें।', 'proposal'],
    ['ta', 'திங்கட்கிழமைக்கு ஒரு டாக்ஸி பதிவு செய்யலாம்.', 'proposal'],
  ] as const)('recognizes %s %s speech', (language, text, kind) => {
    expect(interpretWithRules({ ...baseInput, language, text }).kind).toBe(kind)
  })

  it('treats an unmatched inability to come as a constraint', () => {
    const result = interpretWithRules({ ...baseInput, decisions: [], text: "I can't come." })
    expect(result.kind).toBe('constraint')
    expect(result.targetDecisionId).toBeUndefined()
  })

  it('does not target a withdrawn decision', () => {
    const decisions = baseInput.decisions.map((decision) => ({ ...decision, status: 'withdrawn' as const }))
    expect(interpretWithRules({ ...baseInput, decisions, text: "I can't bring the car." }).targetDecisionId).toBeUndefined()
  })

  it('infers pickup dependency on transport and keeps IDs valid', () => {
    const result = interpretWithRules({ ...baseInput, text: "Let's pick her up at 9 AM." })
    expect(result.dependsOn).toContain('transport')
    expect(result.affectedMemberIds.every((id) => baseInput.members.some((member) => member.id === id))).toBe(true)
  })
})

describe('model response validation', () => {
  const valid = {
    kind: 'change',
    text: 'I need to change the transport plan.',
    affectedMemberIds: ['son'],
    dependsOn: ['transport'],
    targetDecisionId: 'transport',
  }

  it('accepts only suggestions with known ids and kinds', () => {
    expect(validateSuggestion(valid, baseInput)?.source).toBe('llm')
    expect(validateSuggestion({ ...valid, dependsOn: ['missing'] }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, targetDecisionId: 'missing' }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, affectedMemberIds: ['missing'] }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, kind: 'execute' }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, targetDecisionId: 'pickup' }, { ...baseInput, decisions: baseInput.decisions.map((decision) => ({ ...decision, status: 'withdrawn' as const })) })).toBeNull()
    expect(validateSuggestion({ ...valid, text: 'Model changed the speech.' }, baseInput)?.text).toBe(baseInput.text)
  })

  it('rejects oversized text and prototype junk', () => {
    expect(validateSuggestion({ ...valid, text: 'x'.repeat(2001) }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, ['__proto__']: { polluted: true } }, baseInput)).toBeNull()
  })

  it('validates requested translation keys and text', () => {
    expect(validateTranslations({ ml: 'വിവർത്തനം' }, ['ml'])).toEqual({ ml: 'വിവർത്തനം' })
    expect(validateTranslations({ en: 'unexpected' }, ['ml'])).toBeNull()
    expect(validateTranslations({ ml: 'x'.repeat(2001) }, ['ml'])).toBeNull()
  })
})

describe('translation fallback', () => {
  it('uses phrasebook translations and omits unknown languages without a key', async () => {
    await expect(translate("Let's book the appointment for Monday.", 'en', ['ml', 'hi'])).resolves.toEqual({
      ml: 'തിങ്കളാഴ്ചത്തേക്ക് അപ്പോയിന്റ്മെന്റ് ബുക്ക് ചെയ്യാം.',
      hi: 'चलो सोमवार के लिए अपॉइंटमेंट बुक करें।',
    })
    await expect(translate('An unlisted sentence.', 'en', ['ml'])).resolves.toEqual({})
    await expect(translate('I agree.', 'en', ['en'])).resolves.toEqual({})
  })
})

describe('Wispr adapter', () => {
  it('sends the audio and requested language and returns the transcript', async () => {
    let sent: RequestInit | undefined
    const fetchImpl: typeof fetch = async (_input, init) => {
      sent = init
      return new Response(JSON.stringify({ id: 'request-1', text: ' hello ', detected_language: 'en' }), { status: 200 })
    }
    await expect(transcribeWithWispr({ audioBase64: 'YQ==', language: 'en', apiKey: 'private-key', fetchImpl })).resolves.toEqual({
      text: 'hello',
      detectedLanguage: 'en',
    })
    expect(sent?.headers).toEqual({ Authorization: 'Bearer private-key', 'Content-Type': 'application/json' })
    expect(JSON.parse(String(sent?.body))).toEqual({ audio: 'YQ==', language: ['en'] })
  })

  it('does not expose response body or API key in errors', async () => {
    const fetchImpl: typeof fetch = async () => new Response('secret response', { status: 500 })
    await expect(transcribeWithWispr({ audioBase64: 'YQ==', language: 'en', apiKey: 'private-key', fetchImpl })).rejects.toThrow('Wispr transcription request failed')
    await expect(transcribeWithWispr({ audioBase64: 'YQ==', language: 'en', apiKey: 'private-key', fetchImpl })).rejects.not.toThrow('private-key')
    await expect(transcribeWithWispr({ audioBase64: 'YQ==', language: 'en', apiKey: 'private-key', fetchImpl })).rejects.not.toThrow('secret response')
  })
})

describe('contextual plan revisions', () => {
  it('accepts a revised proposal targeting a standing arrangement without inventing new IDs', () => {
    const input = { ...baseInput, text: "Let's take a taxi instead of the car" }
    const raw = { kind: 'proposal', text: input.text, affectedMemberIds: ['son'], dependsOn: [], targetDecisionId: 'transport' }
    expect(validateSuggestion(raw, input)).toMatchObject({ kind: 'proposal', targetDecisionId: 'transport', source: 'llm' })
    expect(validateSuggestion({ ...raw, targetDecisionId: 'invented' }, input)).toBeNull()
  })
})

describe('spoken planning questions and romanised Malayalam', () => {
  it.each(["Shall we meet tomorrow?", "How about meeting at six?", "Can we meet tomorrow?"])('recognises a question-shaped proposal: %s', (text) => {
    expect(interpretWithRules({ ...baseInput, text }).kind).toBe('proposal')
  })
  it('recognises the reported Malayalam commitment and agreement without English-only assumptions', () => {
    expect(interpretWithRules({ ...baseInput, language: 'ml', text: 'Ennal kuzhappamilla, njanum irha koode pokkolam.' }).kind).toBe('commitment')
    expect(interpretWithRules({ ...baseInput, language: 'ml', text: 'Ennal shari sammathichu.', decisions: [baseInput.decisions[1]!] })).toMatchObject({ kind: 'agree', targetDecisionId: 'pickup' })
    expect(interpretWithRules({ ...baseInput, language: 'ml', text: 'Enikku naale varaan pattilla.', decisions: [] }).kind).toBe('constraint')
    expect(interpretWithRules({ ...baseInput, language: 'ml', text: 'Athentha Rahul, naale varaan pattaathathu?' }).kind).toBe('question')
    expect(interpretWithRules({ ...baseInput, language: 'ml', text: 'njan sammathichu ennu paranjilla' }).kind).not.toBe('agree')
  })
})
