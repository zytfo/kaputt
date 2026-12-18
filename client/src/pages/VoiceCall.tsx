import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Room, RoomEvent, Track } from 'livekit-client'
import { Icon, Sheet } from '../../field/UI'
import { photoTime } from '../../field/metadata'
import { api, ApiError, type ReportSummary, type Schemas } from '../api/client'
import type { operations } from '../api/schema'
import { getCitizenId } from '../citizen'
import type { useLocationFix } from './useLocationFix'

type Session = operations['startVoiceSession']['requestBody']['content']['application/json']

// Percept and the backend both read the camera track. Keep publishing the
// selected JPEG for late subscribers, without opening the physical camera.
async function sharePhoto(photo: Blob, stream: MediaStream, signal: AbortSignal) {
  const image = await createImageBitmap(photo)
  try {
    signal.throwIfAborted()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')!
    const track = canvas.captureStream(2).getVideoTracks()[0]
    stream.addTrack(track)
    const draw = () => ctx.drawImage(image, 0, 0)
    draw()
    const timer = window.setInterval(draw, 500)
    signal.addEventListener('abort', () => {
      clearInterval(timer)
      image.close()
    })
  } catch (e) {
    image.close()
    throw e
  }
}

function failure(e: unknown) {
  if (e instanceof ApiError) {
    if (e.status === 409) return 'You already have a call open. End it before trying again.'
    if (e.code === 'voice_busy') return 'All agents are busy. Try again in a minute.'
    if (e.status === 503) return 'The agent is unavailable. You can still send a photo.'
  }
  if (e instanceof DOMException && e.name === 'NotAllowedError')
    return 'Allow microphone and any requested camera access to talk.'
  return 'Couldn’t connect. Check your connection and media permissions.'
}

export default function VoiceCall({
  fix,
  photo,
  taken,
  changeLocation,
  close,
}: {
  fix: ReturnType<typeof useLocationFix>
  photo?: Blob
  taken?: string
  changeLocation: () => void
  close: () => void
}) {
  const { point, accuracy, finding } = fix
  const go = useNavigate()
  const video = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const active = useRef<AbortController | null>(null)
  const [phase, setPhase] = useState('')
  const [error, setError] = useState('')
  const [caption, setCaption] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [report, setReport] = useState<ReportSummary>()
  const canStart = point && accuracy <= 100
  useEffect(() => {
    const stop = () => {
      if (active.current) {
        active.current.abort()
        setPhase('Call ended')
      }
    }
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      active.current?.abort()
    }
  }, [])

  function end() {
    active.current?.abort()
    if (report) go('/reports/' + report.id, { replace: true })
    else close()
  }

  async function start() {
    if (!canStart || active.current) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setPhase('Connecting…')
    setError('')
    setCaption('')
    setBlocked(false)
    const room = new Room()
    const speaker = audio.current!
    const camera = video.current!
    let media: MediaStream | undefined
    let timer: number | undefined
    let timeout: number | undefined
    signal.addEventListener('abort', () => {
      active.current = null
      clearTimeout(timer)
      clearTimeout(timeout)
      media?.getTracks().forEach((track) => track.stop())
      speaker.srcObject = camera.srcObject = null
      void room.disconnect()
    })
    function lost() {
      if (signal.aborted) return
      controller.abort()
      setPhase('Call ended')
    }
    const citizen_id = getCitizenId()
    const list = () =>
      api<ReportSummary[]>('/api/reports?citizen_id=' + citizen_id, { signal, cache: 'no-store' })
    try {
      void room.startAudio().catch(() => {})
      media = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: photo ? false : { facingMode: { ideal: 'environment' } },
      })
      if (signal.aborted) {
        media.getTracks().forEach((track) => track.stop())
        return
      }
      if (photo) await sharePhoto(photo, media, signal)
      signal.throwIfAborted()
      camera.srcObject = new MediaStream(media.getVideoTracks())
      for (const track of media.getTracks()) track.addEventListener('ended', lost, { signal })

      // A room token is not a filing receipt. Only show newly subscribed reports
      // from this citizen's album, including merges into an older report.
      timeout = window.setTimeout(lost, 45000)
      const before = await list().catch(() => undefined)
      signal.throwIfAborted()
      async function refresh() {
        const rows = await list().catch(() => undefined)
        if (signal.aborted) return
        const added = rows?.find((row) => !before?.some((old) => old.id === row.id))
        if (added) setReport(added)
        else timer = window.setTimeout(refresh, 2500)
      }
      const body: Session = { citizen_id, lat: point.lat, lng: point.lng }
      const session = await api<Schemas['VoiceRoom']>('/api/voice/sessions', {
        method: 'POST',
        body: JSON.stringify(body),
        signal,
      })
      signal.throwIfAborted()
      room.on(RoomEvent.TrackSubscribed, (track, _, who) => {
        if (
          signal.aborted ||
          track.kind !== Track.Kind.Audio ||
          !who.identity.startsWith('percept-1-')
        )
          return
        clearTimeout(timeout)
        setPhase('Kaputt · Live')
        track.attach(speaker)
        void speaker.play().catch(() => setBlocked(true))
      })
      room.on(RoomEvent.ParticipantDisconnected, (who) => {
        if (who.identity.startsWith('percept-1-') || who.identity.startsWith('kaputt-host')) lost()
      })
      room.registerTextStreamHandler('lk.transcription', async (reader, who) => {
        const text = await reader.readAll().catch(() => '')
        if (!signal.aborted && text)
          setCaption((who.identity.startsWith('percept-1-') ? 'Kaputt' : 'You') + ' · ' + text)
      })
      setPhase('Waiting for agent…')
      await room.connect(session.livekit_url, session.token)
      if (signal.aborted) return void room.disconnect()
      room.on(RoomEvent.Disconnected, lost)
      await Promise.all(
        media.getTracks().map((track) =>
          room.localParticipant.publishTrack(track, {
            source: track.kind === 'audio' ? Track.Source.Microphone : Track.Source.Camera,
          }),
        ),
      )
      if (before && !signal.aborted) void refresh()
    } catch (e) {
      if (signal.aborted) return
      controller.abort()
      setPhase('')
      setError(failure(e))
    }
  }
  const ended = phase === 'Call ended'
  return (
    <main className="deck voiceCall">
      <video ref={video} className="photo" autoPlay playsInline muted />
      <audio ref={audio} autoPlay />
      <div className="shade" />
      {!phase ? (
        <Sheet close={close}>
          <h2>Talk to Kaputt</h2>
          <p>
            Describe the issue in English. The AI agent can file a report using your{' '}
            {photo ? 'photo' : 'camera'}, microphone and location.
          </p>
          {taken && <small>Photo · {photoTime(taken)}</small>}
          <button className="pill" onClick={changeLocation}>
            <Icon id="pin" />
            {canStart
              ? point.lat.toFixed(5) + ', ' + point.lng.toFixed(5)
              : finding
                ? 'Finding location…'
                : 'Set location'}
          </button>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={!canStart} onClick={start}>
            <Icon id="mic" /> Start call
          </button>
        </Sheet>
      ) : (
        <>
          <header>
            <span className="tag center" role="status">
              {phase}
            </span>
          </header>
          <div className="caption">
            {caption && (
              <p className="note" aria-live="polite">
                {caption}
              </p>
            )}
            {blocked && !ended && (
              <button
                className="pill"
                onClick={() =>
                  audio.current
                    ?.play()
                    .then(() => setBlocked(false))
                    .catch(() => {})
                }
              >
                Enable sound
              </button>
            )}
            {report && (
              <p role="status">
                <Icon id="check" /> In My reports · {report.title}
              </p>
            )}
            {ended && !report && (
              <button className="pill" onClick={() => go('/reports')}>
                My reports
              </button>
            )}
          </div>
          <footer>
            <button className="primary center" onClick={end}>
              {report
                ? ended
                  ? 'View report'
                  : 'End & view report'
                : ended
                  ? 'Close'
                  : 'End call'}
            </button>
          </footer>
        </>
      )}
    </main>
  )
}
