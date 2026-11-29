import { useCallback, useEffect, useRef, useState } from 'react'
import { encodeWav, toBase64 } from './wav'

const TARGET_RATE = 16000
const DEFAULT_MAX_SECONDS = 120
const TIMESLICE_MS = 1000

export type RecorderError = 'recordingFailed' | 'microphoneInUse'
export type RecorderStatus = 'idle' | 'starting' | 'recording' | 'unavailable'

export type Recorder = {
  status: RecorderStatus
  seconds: number
  clip?: string
  error?: RecorderError
  start: () => Promise<void>
  stop: () => Promise<string | undefined>
  cancel: () => void
}

type Session = {
  stream: MediaStream
  recorder: MediaRecorder
  chunks: Blob[]
  tick: number
  cap: number
}

// Only one recorder may hold the microphone. A second start() reports microphoneInUse instead of taking over.
let microphoneHolder: object | undefined
function release(owner: object) {
  if (microphoneHolder === owner) microphoneHolder = undefined
}

async function encodeClip(blob: Blob): Promise<string | undefined> {
  if (typeof AudioContext === 'undefined' || typeof OfflineAudioContext === 'undefined') return undefined
  let decodeContext: AudioContext | undefined
  try {
    decodeContext = new AudioContext()
    const decoded = await decodeContext.decodeAudioData(await blob.arrayBuffer())
    const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE))
    const offline = new OfflineAudioContext(1, frames, TARGET_RATE)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start()
    const rendered = await offline.startRendering()
    return toBase64(encodeWav(rendered.getChannelData(0), TARGET_RATE))
  } catch {
    return undefined
  } finally {
    await decodeContext?.close().catch(() => undefined)
  }
}

async function finalize(session: Session, keep: boolean): Promise<string | undefined> {
  const { recorder, stream, chunks } = session
  if (recorder.state !== 'inactive') {
    await new Promise<void>((resolve) => {
      recorder.addEventListener('stop', () => resolve(), { once: true })
      recorder.addEventListener('error', () => resolve(), { once: true })
      try {
        recorder.stop()
      } catch {
        resolve()
      }
    })
  }
  stream.getTracks().forEach((track) => track.stop())
  if (!keep || chunks.length === 0) return undefined
  return encodeClip(new Blob(chunks, { type: recorder.mimeType }))
}

export function useRecorder(maxSeconds = DEFAULT_MAX_SECONDS): Recorder {
  const [error, setError] = useState<RecorderError>()
  const [clip, setClip] = useState<string>()
  const [status, setStatus] = useState<RecorderStatus>('idle')
  const [seconds, setSeconds] = useState(0)
  const sessionRef = useRef<Session | null>(null)
  const startingRef = useRef(false)
  const generationRef = useRef(0)
  const mountedRef = useRef(false)
  const ownerRef = useRef<object>({})
  const pendingResultRef = useRef<Promise<string | undefined> | null>(null)

  const end = useCallback((keep: boolean): Promise<string | undefined> | undefined => {
    const session = sessionRef.current
    if (!session) return undefined
    sessionRef.current = null
    release(ownerRef.current)
    window.clearInterval(session.tick)
    window.clearTimeout(session.cap)
    setStatus('idle')
    setSeconds(0)
    const generation = generationRef.current
    const result = finalize(session, keep)
    void result.then((audio) => { if (mountedRef.current && generation === generationRef.current) { setClip(audio); if (keep && !audio) setError('recordingFailed') } })
    return result
  }, [])

  const start = useCallback(async () => {
    if (sessionRef.current || startingRef.current) return
    const owner = ownerRef.current
    if (microphoneHolder && microphoneHolder !== owner) {
      setError('microphoneInUse')
      return
    }
    const media: MediaDevices | undefined = globalThis.navigator?.mediaDevices
    if (!media?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus('unavailable')
      return
    }

    setClip(undefined)
    pendingResultRef.current = null
    const generation = ++generationRef.current
    microphoneHolder = owner
    startingRef.current = true
    setError(undefined)
    setStatus('starting')
    let stream: MediaStream
    try {
      stream = await media.getUserMedia({ audio: true })
    } catch {
      startingRef.current = false
      release(owner)
      if (generation === generationRef.current) setStatus('unavailable')
      return
    }
    startingRef.current = false

    // Cancelled, unmounted, or stopped while the permission prompt was open: discard the late stream.
    if (generation !== generationRef.current || !mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop())
      release(owner)
      return
    }

    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream)
    } catch {
      stream.getTracks().forEach((track) => track.stop())
      release(owner)
      setStatus('unavailable')
      return
    }

    const chunks: Blob[] = []
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    })

    const session: Session = {
      stream,
      recorder,
      chunks,
      tick: 0,
      cap: 0,
    }
    recorder.addEventListener('error', () => {
      if (sessionRef.current === session) end(false)
    })
    session.tick = window.setInterval(() => setSeconds((value) => value + 1), 1000)
    session.cap = window.setTimeout(() => {
      if (sessionRef.current !== session) return
      pendingResultRef.current = end(true) ?? null
    }, maxSeconds * 1000)

    sessionRef.current = session
    recorder.start(TIMESLICE_MS)
    setSeconds(0)
    setStatus('recording')
  }, [end, maxSeconds])

  const stop = useCallback(async (): Promise<string | undefined> => {
    generationRef.current += 1
    const ending = end(true)
    if (ending) return ending
    const stored = pendingResultRef.current
    pendingResultRef.current = null
    return stored ?? undefined
  }, [end])

  const cancel = useCallback(() => {
    generationRef.current += 1
    pendingResultRef.current = null
    setClip(undefined)
    setError(undefined)
    if (startingRef.current) {
      release(ownerRef.current)
      setStatus('idle')
    }
    void end(false)
  }, [end])

  useEffect(() => {
    mountedRef.current = true
    const owner = ownerRef.current
    return () => {
      mountedRef.current = false
      generationRef.current += 1
      pendingResultRef.current = null
      void end(false)
      release(owner)
    }
  }, [end])

  return { status, seconds, clip, error, start, stop, cancel }
}
