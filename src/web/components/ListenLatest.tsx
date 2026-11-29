import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleStop, Play } from 'lucide-react'
import { matchingVoices, preferredVoice, setPreferredVoice, setSpeechRate, speechRate, useSpeech } from '../voice/useSpeech'
import { useGroup } from '../lib/context'
import { buildPlan } from '../lib/plan'

export function ListenLatest() {
  const { state, previousVisit: previous, recapEntry, spokenRecapEntry: spokenEntry, active, t } = useGroup()
  const speech = useSpeech()
  const recap = useMemo(() => buildPlan(state, previous), [state, previous])
  const previousNarrative = useRef('')
  const [voice, setVoice] = useState(() => preferredVoice(state.me.language))
  const [rate, setRate] = useState(speechRate)

  useEffect(() => {
    if (!active || spokenEntry.current === recapEntry || !speech.available) return
    const timer = setTimeout(() => {
      spokenEntry.current = recapEntry
      // No significant changes means no automatic speech on return.
      if (recap.hasUpdates) speech.speakParts(recap.parts)
    }, 0)
    return () => clearTimeout(timer)
  }, [recap, recapEntry, active, speech.available, speech.speakParts])

  useEffect(() => {
    const signature = JSON.stringify(recap.parts)
    if (!active || previousNarrative.current && previousNarrative.current !== signature) speech.stop()
    previousNarrative.current = signature
  }, [recap.parts, active, speech.stop])

  return <section className={`listen-latest plan-recap ${speech.speaking ? 'is-speaking' : ''}`} aria-label={t(previous ? 'missedUpdates' : 'hearPlan')}>
    <div className="plan-recap-copy"><strong>{t(previous ? 'missedUpdates' : 'hearPlan')}</strong>
      <p className="plan-narrative">{recap.parts.map((part, index) => <span key={index} lang={part.language}>{part.text} </span>)}</p>
      {previous && <button type="button" className="text-button full-plan-button" onClick={() => speech.speakParts(recap.fullParts)} disabled={!speech.available}>{t('hearFullPlan')}</button>}
      <details><summary>{t('readPlan')}</summary><p>{t('planFor')} {state.group.name}</p>{recap.sections.length ? recap.sections.map((section) => <div className="recap-section" key={section.title}><h3>{section.title}</h3><ul>{section.items.map((item) => <li key={item.id}>{item.text}</li>)}</ul></div>) : <p>{t('noDecisions')}</p>}</details>
      {speech.loading && <p className="playback-status" role="status">{t('generatingAudio')}</p>}
      <details className="playback-settings"><summary>{t('playbackSettings')}</summary>{!speech.cloud && <label>{t('voice')}<select value={voice} onChange={(event) => { setVoice(event.target.value); setPreferredVoice(state.me.language, event.target.value) }}><option value="">{t('automaticVoice')}</option>{matchingVoices(speech.voices, state.me.language).map((item) => <option key={item.voiceURI} value={item.name}>{item.name}</option>)}</select></label>}<label>{t('playbackSpeed')}<select value={rate} onChange={(event) => { const value = Number(event.target.value); setRate(value); setSpeechRate(value) }}>{[.75, .9, 1, 1.1].map((value) => <option key={value} value={value}>{value}×</option>)}</select></label></details>
      {(!speech.available || speech.error) && <p role="status" className="speech-note">{t(!speech.available ? 'voiceUnavailable' : speech.error ?? 'speechFailed')}</p>}
    </div>
    <button type="button" className="button button-primary" disabled={!speech.available || !recap.hasUpdates && !speech.speaking} onClick={() => speech.speaking ? speech.stop() : speech.speakParts(recap.parts)}>{speech.speaking ? <CircleStop aria-hidden="true" /> : <Play aria-hidden="true" />}{speech.speaking ? t('stop') : t('listen')}</button>
  </section>
}
