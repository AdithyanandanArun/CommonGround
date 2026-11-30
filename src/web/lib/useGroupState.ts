import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GroupState, Session } from '../../shared/api'
import { ApiError, createApi } from './api'
import { removeGroupSessions } from './sessions'

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401
}

export function useGroupState(session: Session) {
  const api = useMemo(() => createApi(session.token), [session.token])
  const [state, setState] = useState<GroupState | null>(null)
  const [loading, setLoading] = useState(true)
  const [reconnecting, setReconnecting] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const next = await api.state()
      setState(next)
      return next
    } catch (reason) {
      if (isUnauthorized(reason)) {
        removeGroupSessions(session.groupId)
        setInvalid(true)
      }
      throw reason
    }
  }, [api, session.token])

  useEffect(() => {
    let active = true
    let socket: WebSocket | null = null
    let retryTimer: number | undefined
    let retry = 0
    let disposed = false
    setState(null)
    setInvalid(false)
    setLoading(true)
    setReconnecting(false)
    setError('')

    const connect = () => {
      if (disposed || !active) return
      socket = new WebSocket(api.socketUrl())
      socket.onopen = () => {
        if (!active) return
        retry = 0
        setReconnecting(false)
      }
      socket.onmessage = (event) => {
        if (!active) return
        try {
          const message = JSON.parse(String(event.data)) as { type?: string; state?: GroupState }
          if (message.type === 'state' && message.state) setState(message.state)
        } catch {
          return
        }
      }
      socket.onclose = (event) => {
        if (event.code === 4401 && active) {
          removeGroupSessions(session.groupId)
          setInvalid(true)
          return
        }
        scheduleReconnect()
      }
      socket.onerror = () => socket?.close()
    }
    const scheduleReconnect = () => {
      if (disposed || !active) return
      setReconnecting(true)
      const wait = Math.min(1000 * 2 ** retry, 30000)
      retry += 1
      retryTimer = window.setTimeout(connect, wait)
    }

    api.state().then((next) => {
      if (!active) return
      setState(next)
      setLoading(false)
      connect()
    }).catch((reason: unknown) => {
      if (!active) return
      setLoading(false)
      setError(reason instanceof Error ? reason.message : String(reason))
      if (isUnauthorized(reason)) {
        removeGroupSessions(session.groupId)
        setInvalid(true)
      } else scheduleReconnect()
    })

    return () => {
      disposed = true
      active = false
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      socket?.close()
    }
  }, [api, session.token])

  return { state, setState, loading, reconnecting, invalid, error, setError, refresh, api }
}
