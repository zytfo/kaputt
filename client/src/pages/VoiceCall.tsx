import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Room, RoomEvent, Track } from 'livekit-client'
import { CallReceipt } from './CallReceipt'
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

type Input = 'Microphone' | 'Camera'

// A combined permission failure doesn't tell us which device was blocked.
// Keep completed tracks in the call stream so cancellation releases them
// even while the next permission prompt is open.
async function requestInput(input: Input, media: MediaStream, signal: AbortSignal) {
  const stream = await navigator.mediaDevices.getUserMedia(
    input === 'Microphone' ? { audio: true } : { video: { facingMode: { ideal: 'environment' } } },
  )
  if (signal.aborted) {
    stream.getTracks().forEach((track) => track.stop())
    signal.throwIfAborted()
  }
  stream.getTracks().forEach((track) => media.addTrack(track))
  const tracks = input === 'Microphone' ? stream.getAudioTracks() : stream.getVideoTracks()
  if (!tracks.some((track) => track.readyState === 'live' && track.enabled))
    throw new DOMException('Missing device', 'NotFoundError')
}

function failure(e: unknown, input?: Input) {
  if (input) {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
      return 'Open Kaputt in a browser over HTTPS to use the microphone.'
    const name = e instanceof Error ? e.name : ''
    const alternative =
      input === 'Camera'
        ? 'You can also choose a saved photo first.'
        : 'You can still send a photo.'
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      const help =
        /Android/i.test(navigator.userAgent) && /Firefox/i.test(navigator.userAgent)
          ? 'Check site permissions in Firefox and Android Settings → Apps → Firefox → Permissions.'
          : 'Check site permissions and your browser’s device permissions.'
      return `${input} blocked. ${help} ${alternative}`
    }
    if (name === 'NotFoundError') return `${input} unavailable. ${alternative}`
    return `Couldn’t start the ${input.toLowerCase()}. Close other apps using it and try again.`
  }

  if (e instanceof ApiError) {
    if (e.status === 409) return 'You already have a call open. End it before trying again.'
    if (e.code === 'voice_busy') return 'All agents are busy. Try again in a minute.'
    if (e.status === 503) return 'The agent is unavailable. You can still send a photo.'
  }
  return 'Couldn’t connect to the agent. Check your connection and try again.'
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
  const [receiptPath, setReceiptPath] = useState('')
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

  const ended = phase === 'Call ended'
  function end() {
    active.current?.abort()
    if (report) go('/reports/' + report.id, { replace: true })
    else if (!ended && (receiptPath || phase === 'Kaputt · Live')) setPhase('Call ended')
    else close()
  }

  async function start() {
    if (!canStart || active.current) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setPhase('Starting microphone…')
    setError('')
    setReport(undefined)
    setReceiptPath('')
    setCaption('')
    setBlocked(false)
    const room = new Room()
    const speaker = audio.current!
    const camera = video.current!
    const media = new MediaStream()
    let input: Input | undefined = 'Microphone'
    let timer: number | undefined
    let timeout: number | undefined
    signal.addEventListener('abort', () => {
      active.current = null
      clearTimeout(timer)
      clearTimeout(timeout)
      media.getTracks().forEach((track) => track.stop())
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
      await requestInput(input, media, signal)
      signal.throwIfAborted()
      if (!photo) {
        input = 'Camera'
        setPhase('Starting camera…')
        await requestInput(input, media, signal)
        signal.throwIfAborted()
      }
      input = undefined
      setPhase('Connecting…')
      if (photo) await sharePhoto(photo, media, signal)
      signal.throwIfAborted()
      // The OS can revoke the mic while the camera prompt is open.
      if (media.getAudioTracks()[0]?.readyState !== 'live') {
        input = 'Microphone'
        throw new DOMException('Microphone stopped', 'NotFoundError')
      }
      camera.srcObject = new MediaStream(media.getVideoTracks())
      for (const track of media.getTracks()) track.addEventListener('ended', lost, { signal })

      // Older backends only expose the album. An added item is a navigation
      // hint, never a definitive receipt for this room.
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
      if (session.receipt_available) {
        setReceiptPath(
          '/api/voice/sessions/' +
            encodeURIComponent(session.room) +
            '/receipt?citizen_id=' +
            citizen_id,
        )
      }
      room.on(RoomEvent.Disconnected, lost)
      await Promise.all(
        media.getTracks().map((track) =>
          room.localParticipant.publishTrack(track, {
            source: track.kind === 'audio' ? Track.Source.Microphone : Track.Source.Camera,
          }),
        ),
      )
      if (!session.receipt_available && before && !signal.aborted) void refresh()
    } catch (e) {
      if (signal.aborted) return
      controller.abort()
      setPhase('')
      setError(failure(e, input))
    }
  }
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
          <div className={ended ? 'caption callSummary' : 'caption'}>
            {caption && !ended && (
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
            {receiptPath && <CallReceipt path={receiptPath} ended={ended} />}
            {ended && !receiptPath && !report && (
              <strong>Filing unconfirmed. Check My reports.</strong>
            )}
            {report && <p role="status">New in My reports · {report.title}</p>}
            {(ended || phase === 'Kaputt · Live') && (
              <small>Kaputt does not contact emergency services.</small>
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
