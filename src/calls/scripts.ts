import type { Language } from '../shared/api'

export type CallScript = {
  identity: (name: string) => string
  decision: (text: string) => string
  acknowledged: string
  objected: string
  wrongPerson: string
  invalid: string
  changed: string
}

const en: CallScript = {
  identity: (name) =>
    `Hello. This is Common Ground calling for ${name}. If you are ${name}, press 1. If not, press 2.`,
  decision: (text) =>
    `Your group has decided: ${text} Press 1 if you have heard this. Press 2 if you object.`,
  acknowledged: 'Thank you. Your group will know that you heard this decision.',
  objected: 'Thank you. Your objection has been recorded.',
  wrongPerson: 'Sorry to disturb you. Goodbye.',
  invalid: 'Sorry, that was not a valid choice.',
  changed: 'This decision has changed. We will call you again if a new one is agreed.',
}

const hi: CallScript = {
  identity: (name) =>
    `नमस्ते। यह Common Ground का कॉल है, ${name} के लिए। अगर आप ${name} हैं, तो 1 दबाएँ। अगर नहीं, तो 2 दबाएँ।`,
  decision: (text) =>
    `आपके ग्रुप ने यह फैसला लिया है: ${text} अगर आपने इसे सुन लिया है, तो 1 दबाएँ। अगर आप विरोध करना चाहते हैं, तो 2 दबाएँ। 1 दबाना सिर्फ सुनने की पुष्टि है, सहमति नहीं।`,
  acknowledged: 'धन्यवाद। आपके ग्रुप को पता चल जाएगा कि आपने यह फैसला सुन लिया।',
  objected: 'धन्यवाद। आपकी आपत्ति दर्ज कर ली गई है।',
  wrongPerson: 'क्षमा करें, आपको परेशान किया। अलविदा।',
  invalid: 'क्षमा करें, यह चयन मान्य नहीं था। कृपया 1 या 2 दबाएँ।',
  changed: 'यह फैसला बदल गया है। नया फैसला होने पर हम आपको फिर कॉल करेंगे।',
}

const ml: CallScript = {
  identity: (name) =>
    `നമസ്തേ. Common Ground-ൽ നിന്നുള്ള വിളിയാണിത്. ${name} എന്ന വ്യക്തിക്കുള്ളതാണ്. നിങ്ങൾ ${name} ആണെങ്കിൽ 1 അമർത്തുക. അല്ലെങ്കിൽ 2 അമർത്തുക.`,
  decision: (text) =>
    `നിങ്ങളുടെ ഗ്രൂപ്പ് ഒരു തീരുമാനമെടുത്തു: ${text} നിങ്ങൾ ഇത് കേട്ടുവെങ്കിൽ 1 അമർത്തുക. നിങ്ങൾ എതിർക്കുകയാണെങ്കിൽ 2 അമർത്തുക. 1 അമർത്തുന്നത് സമ്മതമല്ല, കേൾക്കുന്നതിന്റെ അറിയിപ്പ് മാത്രമാണ്.`,
  acknowledged: 'നന്ദി. നിങ്ങൾ ഈ തീരുമാനം കേട്ടുവെന്ന് ഗ്രൂപ്പിനെ അറിയിക്കും.',
  objected: 'നന്ദി. നിങ്ങളുടെ എതിർപ്പ് രേഖപ്പെടുത്തി.',
  wrongPerson: 'ക്ഷമിക്കണം, നിങ്ങളെ ബുദ്ധിമുട്ടിച്ചതിന്. നന്ദി.',
  invalid: 'ക്ഷമിക്കണം, അത് ശരിയായ തിരഞ്ഞെടുപ്പായിരുന്നില്ല. 1 അല്ലെങ്കിൽ 2 അമർത്തുക.',
  changed: 'ഈ തീരുമാനം മാറിയിട്ടുണ്ട്. പുതിയ തീരുമാനമായാൽ ഞങ്ങൾ വീണ്ടും വിളിക്കും.',
}

const ta: CallScript = {
  identity: (name) =>
    `வணக்கம். Common Ground-இலிருந்து அழைக்கிறோம், ${name} க்காக. நீங்கள் ${name} எனில் 1 அழுத்தவும். இல்லையெனில் 2 அழுத்தவும்.`,
  decision: (text) =>
    `உங்கள் குழு ஒரு முடிவு எடுத்துள்ளது: ${text} நீங்கள் இதைக் கேட்டிருந்தால் 1 அழுத்தவும். நீங்கள் எதிர்க்கிறீர்கள் எனில் 2 அழுத்தவும். 1 அழுத்துவது ஒப்புதல் அல்ல, கேட்டதற்கான அறிவிப்பு மட்டுமே.`,
  acknowledged: 'நன்றி. நீங்கள் இந்த முடிவைக் கேட்டதாகக் குழுவிடம் தெரிவிப்போம்.',
  objected: 'நன்றி. உங்கள் எதிர்ப்பு பதிவு செய்யப்பட்டது.',
  wrongPerson: 'மன்னிக்கவும், உங்களைத் தொந்தரவு செய்தோம். விடைபெறுகிறோம்.',
  invalid: 'மன்னிக்கவும், அது சரியான தேர்வு அல்ல. 1 அல்லது 2 அழுத்தவும்.',
  changed: 'இந்த முடிவு மாறிவிட்டது. புதிய முடிவு எடுக்கப்பட்டால் மீண்டும் அழைப்போம்.',
}

export const callScripts: Record<Language, CallScript> = { en, hi, ml, ta }
