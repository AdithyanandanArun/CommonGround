import { useCallback, useEffect, useRef, useState } from 'react'
import { encodeWav, toBase64 } from './wav'

const TARGET_RATE = 16000
const MAX_SECONDS = 120
const TIMESLICE_MS = 1000

export type RecorderStatus = 'idle' | 'recording' | 'unavailable'

export type Recorder = {
  status: RecorderStatus
  seconds: number
  level: number
  start: () => Promise<void>
  stop: () => Promise<string | undefined>
  cancel: () => void
}

type Session = {
  stream: MediaStream
  recorder: MediaRecorder
  chunks: Blob[]
  meter?: AudioContext
  meterTimer: number
  tick: number
  cap: number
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
  window.clearInterval(session.meterTimer)
  void session.meter?.close().catch(() => undefined)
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

export function useRecorder(onLimit: () => void): Recorder {
  const limitRef = useRef(onLimit)
  limitRef.current = onLimit
  const [level, setLevel] = useState(0)
  const [status, setStatus] = useState<RecorderStatus>('idle')
  const [seconds, setSeconds] = useState(0)
  const sessionRef = useRef<Session | null>(null)
  const startingRef = useRef(false)
  const generationRef = useRef(0)
  const mountedRef = useRef(false)

  const end = useCallback((keep: boolean): Promise<string | undefined> | undefined => {
    const session = sessionRef.current
    if (!session) return undefined
    sessionRef.current = null
    window.clearInterval(session.tick)
    window.clearTimeout(session.cap)
    setStatus('idle')
    setSeconds(0)
    setLevel(0)
    return finalize(session, keep)
  }, [])

  const start = useCallback(async () => {
    if (sessionRef.current || startingRef.current) return
    const media: MediaDevices | undefined = globalThis.navigator?.mediaDevices
    if (!media?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus('unavailable')
      return
    }

    const generation = ++generationRef.current
    startingRef.current = true
    let stream: MediaStream
    try {
      stream = await media.getUserMedia({ audio: true })
    } catch {
      startingRef.current = false
      if (generation === generationRef.current) setStatus('unavailable')
      return
    }
    startingRef.current = false

    if (generation !== generationRef.current || !mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }

    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream)
    } catch {
      stream.getTracks().forEach((track) => track.stop())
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
      meterTimer: 0,
      tick: 0,
      cap: 0,
    }
    recorder.addEventListener('error', () => {
      if (sessionRef.current === session) end(false)
    })
    session.tick = window.setInterval(() => setSeconds((value) => value + 1), 1000)
    session.cap = window.setTimeout(() => {
      if (sessionRef.current !== session) return
      limitRef.current()
    }, MAX_SECONDS * 1000)

    try {
      const meter = new AudioContext()
      const analyser = meter.createAnalyser()
      analyser.fftSize = 512
      meter.createMediaStreamSource(stream).connect(analyser)
      const samples = new Uint8Array(analyser.fftSize)
      session.meter = meter
      session.meterTimer = window.setInterval(() => {
        analyser.getByteTimeDomainData(samples)
        let peak = 0
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128))
        setLevel(Math.min(1, peak / 80))
      }, 100)
    } catch {
      session.meterTimer = 0
    }

    sessionRef.current = session
    recorder.start(TIMESLICE_MS)
    setSeconds(0)
    setStatus('recording')
  }, [end])

  const stop = useCallback(async (): Promise<string | undefined> => {
    generationRef.current += 1
    return end(true)
  }, [end])

  const cancel = useCallback(() => {
    generationRef.current += 1
    void end(false)
  }, [end])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      generationRef.current += 1
      void end(false)
    }
  }, [end])

  return { status, seconds, level, start, stop, cancel }
}
