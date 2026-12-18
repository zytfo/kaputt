import { useEffect, useRef, useState } from 'react'
import { Room, RoomEvent, Track } from 'livekit-client'
import {
  api,
  ApiError,
  subscribeEvents,
  type Clock,
  type OpenCall,
  type ReportEvent,
  type VoiceRoom,
  type VoiceStatus,
} from '../api/client'
import { departmentLabel } from '../labels'

type Line = { id: number; who: string; text: string }
type Phase = 'idle' | 'connecting' | 'live' | 'ended'

function payloadOf(event: ReportEvent): Record<string, unknown> {
  return event.payload && typeof event.payload === 'object' ? event.payload : {}
}

function callIdOf(event: ReportEvent): number | null {
  const value = payloadOf(event).call_id
  return typeof value === 'number' ? value : null
}

function roomOf(event: ReportEvent): string | null {
  const value = payloadOf(event).room
  return typeof value === 'string' && value.startsWith('call-') ? value : null
}

function ringLabel(startedAt: string, virtualNow: number): string {
  const started = Date.parse(startedAt)
  const seconds = Number.isNaN(started) ? 0 : Math.max(0, Math.floor((virtualNow - started) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  const clock = `${minutes}:${String(rest).padStart(2, '0')}`
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : clock
}

function failure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'This call has already ended.'
    if (error.status === 503) return 'Live calls are not available right now.'
    return error.message
  }
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return 'Allow the microphone to answer Kaputt.'
  }
  return error instanceof Error ? error.message : String(error)
}

export default function IncomingCall({ onOpenReport }: { onOpenReport: (call: OpenCall) => void }) {
  const [enabled, setEnabled] = useState(false)
  const [calls, setCalls] = useState<OpenCall[]>([])
  const [clock, setClock] = useState<{ virtual: number; real: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [active, setActive] = useState<OpenCall | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [phase, setPhase] = useState<Phase>('idle')
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const roomRef = useRef<Room | null>(null)
  const audioRef = useRef<HTMLDivElement>(null)
  const phaseRef = useRef<Phase>('idle')
  const activeRef = useRef<OpenCall | null>(null)
  const lineId = useRef(0)

  function showPhase(next: Phase) {
    phaseRef.current = next
    setPhase(next)
  }

  function remember(call: OpenCall | null) {
    activeRef.current = call
    setActive(call)
  }

  function clearAudio() {
    audioRef.current?.replaceChildren()
  }

  function dropRoom() {
    const room = roomRef.current
    roomRef.current = null
    clearAudio()
    room?.disconnect()
  }

  useEffect(() => {
    let dead = false
    api<VoiceStatus>('/api/voice/status')
      .then((status) => {
        if (!dead && status.live_department_calls) setEnabled(true)
      })
      .catch(() => {})
    return () => {
      dead = true
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    let dead = false

    async function load() {
      try {
        const [open, now] = await Promise.all([
          api<OpenCall[]>('/api/admin/voice/calls'),
          api<Clock>('/api/admin/clock'),
        ])
        if (dead) return
        setClock({ virtual: Date.parse(now.now), real: Date.now() })
        const current = activeRef.current?.room
        setCalls(open.filter((call) => call.room !== current))
      } catch {
        // A missed refresh leaves the last ringing list on screen.
      }
    }

    function finish(event: ReportEvent) {
      const id = callIdOf(event)
      if (id == null || activeRef.current?.call_id !== id) return
      setNote(event.message)
      showPhase('ended')
      dropRoom()
    }

    void load()
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    const unsubscribe = subscribeEvents({}, (event) => {
      if (event.type === 'call_started' && roomOf(event)) void load()
      if (event.type === 'call_finished') {
        finish(event)
        void load()
      }
    })

    return () => {
      dead = true
      window.clearInterval(timer)
      unsubscribe()
      dropRoom()
    }
  }, [enabled])

  async function answer(call: OpenCall) {
    if (phaseRef.current === 'connecting' || phaseRef.current === 'live') return
    setError(null)
    setNote(null)
    setLines([])
    showPhase('connecting')
    remember(call)
    setCalls((prev) => prev.filter((item) => item.room !== call.room))
    onOpenReport(call)

    const room = new Room()
    roomRef.current = room
    const unlock = room.startAudio()
    try {
      await unlock
      const creds = await api<VoiceRoom>(`/api/admin/voice/rooms/${encodeURIComponent(call.room)}/token`, {
        method: 'POST',
      })
      if (roomRef.current !== room) return
      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio || roomRef.current !== room) return
        const element = track.attach()
        element.autoplay = true
        audioRef.current?.appendChild(element)
      })
      room.registerTextStreamHandler('lk.transcription', async (reader, who) => {
        const text = (await reader.readAll()).trim()
        const final = reader.info.attributes?.['lk.transcription_final']
        if (!text || final === 'false' || roomRef.current !== room) return
        const whoLabel = who.identity.startsWith('percept-1-') ? 'Kaputt' : 'You'
        const id = ++lineId.current
        setLines((prev) => [...prev, { id, who: whoLabel, text }].slice(-12))
      })
      room.on(RoomEvent.Disconnected, () => {
        if (roomRef.current !== room) return
        roomRef.current = null
        clearAudio()
        if (phaseRef.current !== 'ended') showPhase('idle')
      })
      await room.connect(creds.livekit_url, creds.token)
      if (roomRef.current !== room) {
        room.disconnect()
        return
      }
      await room.localParticipant.setMicrophoneEnabled(true)
      showPhase('live')
    } catch (caught) {
      if (roomRef.current === room) {
        roomRef.current = null
        room.disconnect()
        clearAudio()
        remember(null)
        showPhase('idle')
      }
      setError(failure(caught))
    }
  }

  function hangUp() {
    dropRoom()
    showPhase('idle')
    remember(null)
    setLines([])
  }

  function dismiss() {
    showPhase('idle')
    remember(null)
    setNote(null)
    setLines([])
  }

  const virtualNow = clock ? clock.virtual + (now - clock.real) : now
  const onCall = phase === 'connecting' || phase === 'live' || phase === 'ended'
  if (!enabled || (!onCall && calls.length === 0 && !error)) return null

  return (
    <div className="incoming-stack">
      {onCall && active && (
        <section className={phase === 'ended' ? 'incoming ended' : 'incoming live'} aria-live="polite">
          <div className="incoming-copy">
            <p className="eyebrow">Incoming call</p>
            <strong>{active.title || `Report #${active.report_id}`}</strong>
            <span className="muted">
              {departmentLabel(active.department)} · report #{active.report_id}
            </span>
            <p>
              {phase === 'connecting' && 'Joining the call…'}
              {phase === 'live' && 'Kaputt is on the line. Say when a crew will come.'}
              {phase === 'ended' && (note ?? 'Call ended.')}
            </p>
            {lines.length > 0 && (
              <ul className="captions">
                {lines.map((line) => (
                  <li key={line.id}>
                    <strong>{line.who}:</strong> {line.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {phase === 'ended' ? (
            <button type="button" className="ghost" onClick={dismiss}>
              Close
            </button>
          ) : (
            <button type="button" className="danger" onClick={hangUp}>
              Hang up
            </button>
          )}
        </section>
      )}

      {calls.map((call) => (
        <section className="incoming" key={call.room}>
          <div className="incoming-copy">
            <p className="eyebrow">Incoming call</p>
            <strong>{call.title || `Report #${call.report_id}`}</strong>
            <span className="muted">
              {departmentLabel(call.department)} · report #{call.report_id} · ringing {ringLabel(call.started_at, virtualNow)}
            </span>
          </div>
          <button type="button" disabled={phase === 'connecting' || phase === 'live'} onClick={() => answer(call)}>
            Answer
          </button>
        </section>
      ))}
      {error && <p className="error">{error}</p>}
      <div ref={audioRef} className="call-audio" />
    </div>
  )
}
