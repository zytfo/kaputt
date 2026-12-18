import { usePhoto } from './helpers'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Deck, Icon, Photo, Tool } from './UI'
const sheets = [
  new URL('./0.jpg', import.meta.url),
  new URL('./1.jpg', import.meta.url),
  new URL('./2.jpg', import.meta.url),
]
async function jpeg(source: HTMLVideoElement | HTMLImageElement, sample?: number, after = false) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight
  const w = sample === undefined ? width : Math.floor(width / 3),
    h = sample === undefined ? height : Math.floor(height / 2)
  if (!w || !h) throw Error('Camera is still starting')
  const pad = sample === undefined ? 0 : 3
  const canvas = document.createElement('canvas'),
    scale = Math.min(1, 1920 / Math.max(w, h))
  canvas.width = w * scale
  canvas.height = h * scale
  canvas
    .getContext('2d')!
    .drawImage(
      source,
      sample === undefined ? 0 : (sample % 3) * w + pad,
      after && sample !== undefined ? h + pad : pad,
      w - 2 * pad,
      h - 2 * pad,
      0,
      0,
      canvas.width,
      canvas.height,
    )
  return new Promise<Blob>((ok, no) =>
    canvas.toBlob((blob) => (blob ? ok(blob) : no(Error('Invalid photo'))), 'image/jpeg', 0.9),
  )
}
async function fromFile(file: File) {
  const image = new Image()
  image.src = URL.createObjectURL(file)
  try {
    await image.decode()
    return await jpeg(image)
  } finally {
    URL.revokeObjectURL(image.src)
  }
}
export function Camera({
  shot,
  top,
  exit,
  sample,
  reference,
  after = false,
  message,
  cycle,
}: {
  shot: (data: Blob, demo: boolean) => void
  top?: ReactNode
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
    const img = new Image()
    img.src = sheets[Math.floor(sample / 3)].href
    img
      .decode()
      .then(() => jpeg(img, sample, after))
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
          setError('Use the shutter or choose a saved photo.')
        }
      }
    }
    connect()
    return () => {
      alive = false
      media?.getTracks().forEach((t) => t.stop())
    }
  }, [live])
  async function take(file?: File) {
    if (!file && !live && !demo) {
      input.current?.click()
      return
    }
    if (!file && demo && !scene) return
    setBusy('Preparing photo')
    try {
      shot(file ? await fromFile(file) : demo ? scene! : await jpeg(video.current!), !file && demo)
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
        if (f) void take(f)
        e.target.value = ''
      }}
    />
  )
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
        <button
          className="pill"
          onClick={() => {
            setError('')
            if (native && sample !== undefined) {
              setNative(false)
            } else setLive(!live)
          }}
        >
          {demo ? 'Demo' : native && sample !== undefined ? 'Use demo' : live ? 'Live' : 'Live camera'}
          <Icon id="camera" />
        </button>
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
        {after ? <span style={{ width: 48 }} /> : <Tool icon="grid" label="My reports" action={exit} />}
      </footer>
      {picker(true)}
      {picker(false)}
    </Deck>
  )
}
