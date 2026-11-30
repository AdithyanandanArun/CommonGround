import type { GroupState, VoiceSetup } from '../../shared/api'

/** Same limit the server enforces on the key field. The key is never echoed back, so only booleans reach the browser. */
export const SARVAM_KEY_MAX_LENGTH = 256

export function sarvamReady(state: GroupState): boolean {
  return state.integrations.some((integration) => integration.id === 'sarvam' && integration.ready)
}

/** Dictation works with a Sarvam key (speech in and out) or a Wispr key (speech in). */
export function dictationReady(state: GroupState): boolean {
  return state.integrations.some((integration) => (integration.id === 'sarvam' || integration.id === 'wispr') && integration.ready)
}

/**
 * The server's answer, with a fallback for responses that predate `voiceSetup`. Demo people are shared and
 * switchable, so nobody can configure keys in a demo group whatever the role says.
 */
export function voiceSetupOf(state: GroupState): VoiceSetup {
  if (state.voiceSetup) return { ...state.voiceSetup, canConfigure: state.voiceSetup.canConfigure && !state.group.isDemo }
  return {
    canConfigure: false,
    groupKeyConfigured: false,
  }
}

export type VoiceStatus = 'group-key' | 'deployment-key' | 'admin-setup' | 'member-setup' | 'demo'

export function voiceStatus(state: GroupState): VoiceStatus {
  const { canConfigure, groupKeyConfigured } = voiceSetupOf(state)
  if (sarvamReady(state)) return groupKeyConfigured ? 'group-key' : 'deployment-key'
  if (state.group.isDemo) return 'demo'
  return canConfigure ? 'admin-setup' : 'member-setup'
}
