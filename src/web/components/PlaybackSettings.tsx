import { useId, useState } from 'react'
import { useGroup } from '../lib/context'
import { matchingVoices, preferredVoice, setPreferredVoice, setSpeechRate, speechRate, useSpeech } from '../voice/useSpeech'

export function PlaybackSettings() {
  const { state, t } = useGroup()
  const speech = useSpeech()
  const id = useId()
  const [voice, setVoice] = useState(() => preferredVoice(state.me.language))
  const [rate, setRate] = useState(speechRate)
  return <section className="panel-section playback-settings" aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{t('playbackSettings')}</h3>
    <p className="panel-note">Playback changes apply immediately across groups in this browser.</p>
    {!speech.cloud && <label className="panel-field">{t('voice')}
      <select className="panel-select" value={voice} onChange={(event) => { setVoice(event.target.value); setPreferredVoice(state.me.language, event.target.value) }}>
        <option value="">{t('automaticVoice')}</option>
        {matchingVoices(speech.voices, state.me.language).map((item) => <option key={item.voiceURI} value={item.name}>{item.name}</option>)}
      </select>
    </label>}
    <label className="panel-field">{t('playbackSpeed')}
      <select className="panel-select" value={rate} onChange={(event) => { const value = Number(event.target.value); setRate(value); setSpeechRate(value) }}>
        {[.75, .9, 1, 1.1].map((value) => <option key={value} value={value}>{value}×</option>)}
      </select>
    </label>
  </section>
}
