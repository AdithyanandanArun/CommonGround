export type FlowDevice = 'windows' | 'mac' | 'mobile' | 'other'

export function flowDevice(userAgent: string, touchPoints: number): FlowDevice {
  if (/Android|iPhone|iPad/i.test(userAgent)) return 'mobile'
  if (/Macintosh/i.test(userAgent)) return touchPoints > 1 ? 'mobile' : 'mac'
  if (/Windows/i.test(userAgent)) return 'windows'
  return 'other'
}

export const flowShortcuts: Record<FlowDevice, string[]> = {
  windows: ['Ctrl', 'Win', 'Space'],
  mac: ['Fn', 'Space'],
  mobile: [],
  other: [],
}

export function isDictated(before: string, after: string, inputType: string): boolean {
  if (inputType === 'insertFromPaste') return after.trim().length > 0
  if (inputType.startsWith('delete')) return false
  return after.length - before.length >= 8
}
