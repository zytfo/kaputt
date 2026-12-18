import { usePhoto } from './helpers'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Deck, Icon, Photo, Tool } from './UI'
import { readPhotoInfo, type PhotoInfo } from './metadata'
import { jpeg, fromFile, samplePhoto } from './photos'
export function Camera({
  shot,
  onCaptureStart,
  top,
  voice,
  landing,
  exit,
  sample,
  reference,
  after = false,
  message,
  cycle,
}: {
  shot: (data: Blob, demo: boolean, gallery?: PhotoInfo) => void
  onCaptureStart?: () => void
  top?: ReactNode
  voice?: ReactNode
  landing?: boolean
  exit: () => void
  sample?: number
  reference?: string | null
  after?: boolean
  message?: string
  cycle?: () => void
}) {
  const video = useRef<HTMLVideoElement>(null),
    input = useRef<HTMLInputElement>(null),
    library = useRef<HTMLInputElement>(null)
  const [native, setNative] = useState(false)
  const [live, setLive] = useState(false),
    [scene, setScene] = useState<Blob>()
  const src = usePhoto(scene)
  const [hold, setHold] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState('')
  const demo = sample !== undefined && !live && !native
  useEffect(() => {
    if (!demo || sample === undefined) return
    let alive = true
    samplePhoto(sample, after)
      .then((blob) => {
        if (alive) {
          setScene(blob)
        }
      })
      .catch(() => setError('Sample unavailable'))
    return () => {
      alive = false
    }
  }, [sample, after, demo])
  useEffect(() => {
    if (!live) return
    let alive = true,
      media: MediaStream | undefined
    async function connect() {
      try {
        media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
        if (!alive) {
          media.getTracks().forEach((t) => t.stop())
          return
        }
        video.current!.srcObject = media
      } catch {
        if (alive) {
          setLive(false)
          setNative(true)
          setError(
            landing
              ? 'Tap Take photo again to use your device picker.'
              : 'Use the shutter or choose a saved photo.',
          )
        }
      }
    }
    connect()
    return () => {
      alive = false
      media?.getTracks().forEach((t) => t.stop())
    }
  }, [live, landing])
  function openCamera() {
    setError('')
    if (native || !navigator.mediaDevices?.getUserMedia) input.current?.click()
    else setLive(true)
  }
  async function take(file?: File, gallery = false) {
    if (!file && !live && !demo) {
      input.current?.click()
      return
    }
    if (!file && demo && !scene) return
    if (!gallery && (file || !demo)) onCaptureStart?.()
    setBusy('Preparing photo')
    try {
      if (file) {
        // Read the original in parallel with canvas conversion. Only the resized
        // JPEG is shared with the preview service, never the original EXIF.
        const [photo, metadata] = await Promise.all([
          fromFile(file),
          gallery && !after ? readPhotoInfo(file) : undefined,
        ])
        shot(photo, false, metadata)
      } else shot(demo ? scene! : await jpeg(video.current!), demo)
    } catch {
      setError('Try a different photo or use JPEG.')
    } finally {
      setBusy('')
    }
  }
  const picker = (capture: boolean) => (
    <input
      hidden
      ref={capture ? input : library}
      type="file"
      accept="image/*"
      capture={capture ? 'environment' : undefined}
      onChange={(e) => {
        const f = e.target.files?.[0]
        if (f) void take(f, !capture)
        e.target.value = ''
      }}
    />
  )
  if (landing && !live) {
    return (
      <Deck mode="welcome" busy={busy} moves={{ up: ['Reports', exit] }}>
        <div className="city" aria-hidden="true">
          <div className="finder" />
        </div>
        <header>
          {top}
          <button className="pill" onClick={exit}>
            <Icon id="grid" /> My reports
          </button>
        </header>
        <section className="welcomeActions">
          <h1>
            What needs <br />
            fixing?
          </h1>
          <div className="welcomeRow">
            <button className="primary" onClick={openCamera}>
              <Icon id="camera" /> Take photo
            </button>
            {voice || (
              <span className="pill offline" role="status">
                <Icon id="mic" /> Agent offline
              </span>
            )}
          </div>
          <div className="welcomeRow">
            <button onClick={() => library.current?.click()}>
              <Icon id="image" /> Choose photo
            </button>
          </div>
          <small role="status">{error || message}</small>
        </section>
        {picker(true)}
        {picker(false)}
      </Deck>
    )
  }
  return (
    <Deck
      busy={busy}
      moves={{
        up: [after ? 'Queue' : 'Reports', exit],
        left: demo && cycle ? ['Next sample', cycle] : undefined,
      }}
    >
      {live ? (
        <video autoPlay playsInline muted ref={video} className="photo" />
      ) : (
        <Photo src={demo ? src : null} />
      )}
      {hold && <Photo src={reference} />}
      <div className="shade" />
      <header>
        {top || <Tool icon="x" label="Cancel capture" action={exit} />}
        {landing ? (
          <Tool icon="x" label="Close camera" action={() => setLive(false)} />
        ) : (
          <button
            className="pill"
            onClick={() => {
              setError('')
              if (native && sample !== undefined) {
                setNative(false)
              } else setLive(!live)
            }}
          >
            {demo
              ? 'Demo'
              : native && sample !== undefined
                ? 'Use demo'
                : live
                  ? 'Live'
                  : 'Live camera'}
            <Icon id="camera" />
          </button>
        )}
      </header>
      {!live && !demo && (
        <div className="middle">
          <Icon id="camera" />
          <h1>{after ? 'After photo' : 'Kaputt'}</h1>
          <p>{after ? 'Match the original angle' : 'Photograph a public issue'}</p>
        </div>
      )}
      {reference && (
        <button
          data-own
          className="inset"
          aria-label="Hold to compare original"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            setHold(true)
          }}
          onLostPointerCapture={() => setHold(false)}
          onKeyDown={() => setHold(true)}
          onKeyUp={() => setHold(false)}
        >
          <img src={reference} alt="Original" />
          Hold
        </button>
      )}
      {voice && <div className="voiceEntry">{voice}</div>}
      <p className="cameraTip" role="status">
        {error ||
          message ||
          (after
            ? 'Match the original angle'
            : demo
              ? 'Sample photo · Swipe left for another'
              : 'Photos are uploaded for suggestions')}
      </p>
      <footer className="cameraFoot">
        <Tool icon="image" label="Choose saved photo" action={() => library.current?.click()} />
        <button className="shutter" aria-label="Take photo" onClick={() => take()} />
        {after ? (
          <span style={{ width: 48 }} />
        ) : (
          <Tool icon="grid" label="My reports" action={exit} />
        )}
      </footer>
      {picker(true)}
      {picker(false)}
    </Deck>
  )
}
