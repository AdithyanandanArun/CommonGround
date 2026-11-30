import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleStop, Play } from 'lucide-react'
import { useSpeech } from '../voice/useSpeech'
import { useGroup } from '../lib/context'
import type { ConversationSummary } from '../../shared/api'
import { buildPlan } from '../lib/plan'

export function ListenLatest() {
  const { state, previousVisit: previous, recapEntry, spokenRecapEntry: spokenEntry, active, t, api } = useGroup()
  const speech = useSpeech()
  const recap = useMemo(() => buildPlan(state, previous), [state, previous])
  const previousNarrative = useRef('')
  const [generated, setGenerated] = useState<{ signature: string; summary: ConversationSummary }>()
  const [preparingSummary, setPreparingSummary] = useState(false)
  const requestedFull = useRef(false)
  const [full, setFull] = useState(false)
  const summaryPrevious = full ? undefined : previous
  const signature = JSON.stringify({ language: state.me.language, formerMembers:state.formerMembers, members: state.members.map(({ id, name }) => ({ id, name })), messages: state.messages.filter((message) => message.status === 'posted').map(({ id, text, kind, decisionId, responses, translations }) => ({ id, text, kind, decisionId, responses, translated: translations[state.me.language] })), decisions: state.decisions.map(({ id, status, versions, dependsOn, translations }) => ({ id, status, translated: translations[state.me.language], version: versions.at(-1)?.number, votes: versions.at(-1)?.votes, dependsOn })), previous: summaryPrevious })
  useEffect(() => {
    const controller = new AbortController()
    setPreparingSummary(true)
    const timer = setTimeout(() => {
      api.summary(summaryPrevious, controller.signal).then((summary) => { if (!controller.signal.aborted) setGenerated({ signature, summary }) }).catch(() => undefined).finally(() => { if (!controller.signal.aborted) setPreparingSummary(false) })
    }, 500)
    return () => { clearTimeout(timer); controller.abort() }
  }, [signature, api])
  useEffect(() => { setFull(false) }, [recapEntry])
  const summary = generated?.signature === signature ? generated.summary : undefined
  const parts = summary ? [{ text: summary.text, language: summary.language }] : recap.parts
  const hasUpdates = summary?.hasUpdates ?? recap.hasUpdates
  const ready = !preparingSummary && Boolean(summary) && summary?.ready !== false


  useEffect(() => {
    if (!active || spokenEntry.current === recapEntry || !speech.available || !ready || full) return
    const timer = setTimeout(() => {
      spokenEntry.current = recapEntry
      // No significant changes means no automatic speech on return.
      if (hasUpdates) speech.speakParts(parts)
    }, 0)
    return () => clearTimeout(timer)
  }, [signature, ready, full, recapEntry, active, speech.available, speech.speakParts])

  useEffect(() => {
    const signature = JSON.stringify(parts)
    if (!active || previousNarrative.current && previousNarrative.current !== signature) speech.stop()
    previousNarrative.current = signature
  }, [signature, summary?.text, active, speech.stop])
  useEffect(() => {
    if (full && ready && requestedFull.current) { requestedFull.current = false; speech.speakParts(parts) }
  }, [full, ready, signature])

  return <section className={`listen-latest plan-recap ${speech.speaking ? 'is-speaking' : ''}`} aria-label={t(previous ? 'missedUpdates' : 'hearPlan')}>
    <div className="plan-recap-copy"><strong>{full || !previous ? t('conversationSummary') : t('missedUpdates')}</strong>
      <p className="plan-narrative">{parts.map((part, index) => <span key={index} lang={part.language}>{part.text} </span>)}</p>
      {previous && <button type="button" className="text-button full-plan-button" onClick={() => { requestedFull.current = true; setFull(true); if (full && ready) { requestedFull.current = false; speech.speakParts(parts) } }} disabled={!speech.available}>{t('hearFullPlan')}</button>}
      {preparingSummary && <p role="status">{t('preparingSummary')}</p>}
      {summary?.ready === false && <p role="status">{t('waitingTranslation')}</p>}
      {speech.loading && <p className="playback-status" role="status">{t('generatingAudio')}</p>}
      {(!speech.available || speech.error) && <p role="status" className="speech-note">{t(!speech.available ? 'voiceUnavailable' : speech.error ?? 'speechFailed')}</p>}
    </div>
    <button type="button" className="button button-primary" disabled={!speech.available || preparingSummary || summary?.ready === false || !hasUpdates && !speech.speaking} onClick={() => speech.speaking ? speech.stop() : speech.speakParts(parts)}>{speech.speaking ? <CircleStop aria-hidden="true" /> : <Play aria-hidden="true" />}{speech.speaking ? t('stop') : t('listen')}</button>
  </section>
}
