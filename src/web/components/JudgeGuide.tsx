import { usePublicMode } from '../lib/publicMode'
import { publicText } from '../lib/publicText'
import '../styles/access.css'

/** Compact key guide for public mode. It points to existing controls and has no credential fields. */
export function JudgeGuide({ admin }: { admin?: boolean }) {
  if (!usePublicMode().enabled) return null
  const inSettings = admin !== undefined
  return <details className="judge-guide" open={inSettings}>
    <summary>{publicText.guideTitle}</summary>
    <ul>{publicText.guideItems.map((item) => <li key={item}>{item}</li>)}</ul>
    {inSettings && <p>{admin ? publicText.settingsWhere : publicText.adminOnly}</p>}
  </details>
}
