import { gatherSpeechXml, gatherXml, sayAndHangupXml } from './vobiz'
import { DIAL_IN_PIN_DIGITS } from './pin'

// Inbound dial-in: a member calls the Common Ground number, enters a PIN from the app,
// hears the agreed plan, and may object by speech. Nothing is recorded until the spoken
// objection is read back and confirmed with 1.

export type SpeakLanguage = 'en' | 'hi'

export const INBOUND_PIN_TTL_MS = 5 * 60 * 1000
export const INBOUND_CALL_TTL_MS = 10 * 60 * 1000
export const INBOUND_MAX_TURNS = 20
export const INBOUND_MAX_PIN_TRIES = 3
export const INBOUND_MAX_STRIKES = 2
export const INBOUND_MAX_RETRIES = 2
export const INBOUND_SPEECH_LANGUAGE = 'en-IN'
export const OBJECTION_REASON_MAX = 300

export function normalizeReason(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, OBJECTION_REASON_MAX)
}

export function speakLanguageOf(language: string): SpeakLanguage {
  return language === 'hi' ? 'hi' : 'en'
}

export type InboundCopy = {
  pinPrompt: string
  pinWrong: string
  pinLocked: string
  plan: (text: string) => string
  heard: string
  speechPrompt: string
  readBack: (reason: string) => string
  objected: string
  noObjection: string
  stale: string
  invalid: string
  silent: string
  wrongNumber: string
  limit: string
  failure: string
  goodbye: string
}

const en: InboundCopy = {
  goodbye: 'Goodbye.',
  pinPrompt: `Welcome to Common Ground. Please enter your ${DIAL_IN_PIN_DIGITS} digit PIN now.`,
  pinWrong: 'That PIN did not match. Please try again.',
  pinLocked: 'Too many wrong attempts. Goodbye.',
  plan: (text) => `Your group has decided: ${text} Press 1 if you have heard this. Press 2 to object.`,
  heard: 'Thank you. Your group will know that you heard this decision.',
  speechPrompt: 'Please say your objection now, in a few words, and then pause.',
  readBack: (reason) => `You said: ${reason}. Press 1 to confirm this objection. Press 2 to say it again.`,
  objected: 'Thank you. Your objection and your reason have been recorded for the group.',
  noObjection: 'No objection has been recorded. Thank you for calling. Goodbye.',
  stale: 'This decision has changed. We will call you again if a new decision is agreed. Goodbye.',
  invalid: 'Sorry, that was not a valid choice.',
  silent: 'We did not hear anything.',
  wrongNumber: 'This number is not set up for Common Ground. Goodbye.',
  limit: 'This call has run for too long. Please call again. Goodbye.',
  failure: 'Sorry, something went wrong. Please try again later. Goodbye.',
}

const hi: InboundCopy = {
  goodbye: 'अलविदा।',
  pinPrompt: `Common Ground में आपका स्वागत है। कृपया अब अपना ${DIAL_IN_PIN_DIGITS} अंकों का PIN दर्ज करें।`,
  pinWrong: 'यह PIN मेल नहीं खाता। कृपया फिर से कोशिश करें।',
  pinLocked: 'गलत प्रयास बहुत हो गए। अलविदा।',
  plan: (text) => `आपके ग्रुप ने यह फैसला लिया है: ${text} अगर आपने इसे सुन लिया है, तो 1 दबाएँ। विरोध करना है, तो 2 दबाएँ।`,
  heard: 'धन्यवाद। आपके ग्रुप को पता चल जाएगा कि आपने यह फैसला सुन लिया।',
  speechPrompt: 'कृपया अब अपनी आपत्ति कुछ शब्दों में बोलें, फिर रुकें।',
  readBack: (reason) => `आपने कहा: ${reason}. इस आपत्ति की पुष्टि के लिए 1 दबाएँ। फिर से बोलने के लिए 2 दबाएँ।`,
  objected: 'धन्यवाद। आपकी आपत्ति और उसका कारण ग्रुप के लिए दर्ज कर लिया गया है।',
  noObjection: 'कोई आपत्ति दर्ज नहीं हुई। कॉल करने के लिए धन्यवाद। अलविदा।',
  stale: 'यह फैसला बदल गया है। नया फैसला होने पर हम आपको फिर कॉल करेंगे। अलविदा।',
  invalid: 'क्षमा करें, यह चयन मान्य नहीं था।',
  silent: 'हमें कुछ सुनाई नहीं दिया।',
  wrongNumber: 'यह नंबर Common Ground के लिए सेट नहीं है। अलविदा।',
  limit: 'यह कॉल बहुत देर तक चली। कृपया फिर से कॉल करें। अलविदा।',
  failure: 'क्षमा करें, कुछ गड़बड़ हो गई। कृपया बाद में फिर कोशिश करें। अलविदा।',
}

export const inboundCopy: Record<SpeakLanguage, InboundCopy> = { en, hi }

// Every prompt that opens a Gather carries its turn number: the one open question the call is waiting on.
export type InboundTurn =
  | { kind: 'pin'; say: string; turn: number }
  | { kind: 'dtmf'; say: string; language: SpeakLanguage; digits: number; turn: number }
  | { kind: 'speech'; say: string; language: SpeakLanguage; turn: number }
  | { kind: 'hangup'; say: string; language: SpeakLanguage }

// Each Gather posts to its own signed path. Vobiz signs the path, so a late, replayed or
// duplicated answer can only be matched to the prompt that asked for it.
export function inboundTurnUrl(baseUrl: string, turn: number): string {
  return `${baseUrl}/api/vobiz/inbound/turn/${turn}`
}

// Prompts for the PIN step are always English: the member is not identified until the PIN matches.
export function inboundResponseXml(turn: InboundTurn, baseUrl: string): string {
  if (turn.kind === 'hangup') return sayAndHangupXml({ text: turn.say, language: turn.language })
  const action = inboundTurnUrl(baseUrl, turn.turn)
  if (turn.kind === 'pin') return gatherXml({ action, text: turn.say, language: 'en', numDigits: DIAL_IN_PIN_DIGITS, executionTimeout: 15 })
  if (turn.kind === 'dtmf') return gatherXml({ action, text: turn.say, language: turn.language, numDigits: turn.digits, executionTimeout: 15 })
  return gatherSpeechXml({ action, text: turn.say, language: turn.language, speechLanguage: INBOUND_SPEECH_LANGUAGE, executionTimeout: 20 })
}

export function inboundFallbackXml(): string {
  return sayAndHangupXml({ text: en.failure, language: 'en' })
}
