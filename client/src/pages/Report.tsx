import { useEffect, useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError, type SubmitResult } from '../api/client'
import { getCitizenId } from '../citizen'
import { Camera } from '../../field/Camera'
import { Deck, Icon, Photo, Sheet, Tool } from '../../field/UI'
import { team, usePhoto } from '../../field/helpers'
import { MapContainer, TileLayer, CircleMarker, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
type Point = { lat: number; lng: number }
import { demoMode, fieldPath, sampleTeams, previewEnabled, type Preview } from '../api/field'
import scenes from '../../field/samples.json'
type Sample = (typeof scenes)[number]
import { submitDemo, listDemo } from '../api/demo'
function Pin({ onPick }: { onPick: (p: Point) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) })
  return null
}
function Location({
  point,
  pick,
  close,
}: {
  point?: Point
  pick: (p: Point) => void
  close: () => void
}) {
  const [p, set] = useState(point)
  return (
    <Sheet close={close}>
      <h2>Where is it?</h2>
      <p>Tap the map to place the pin.</p>
      <MapContainer
        center={point || [48.208, 16.372]}
        zoom={point ? 16 : 13}
        style={{ height: '34dvh' }}
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="© OpenStreetMap contributors"
        />
        <Pin onPick={set} />
        {p && (
          <CircleMarker
            center={p}
            radius={9}
            pathOptions={{ color: 'white', fillColor: '#151617', fillOpacity: 1 }}
          />
        )}
      </MapContainer>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          pick({ lat: Number(f.get('lat')), lng: Number(f.get('lng')) })
        }}
      >
        <div className="coords" key={p?.lat + ',' + p?.lng}>
          {(['lat', 'lng'] as const).map((k) => (
            <input
              key={k}
              name={k}
              placeholder={k === 'lat' ? 'Latitude' : 'Longitude'}
              aria-label={k}
              required
              type="number"
              step="any"
              min={k === 'lat' ? -90 : -180}
              max={k === 'lat' ? 90 : 180}
              defaultValue={p?.[k].toFixed(6)}
            />
          ))}
        </div>
        <button className="primary">Use location</button>
      </form>
    </Sheet>
  )
}
export default function Report() {
  const go = useNavigate()
  const [samples, setSamples] = useState<Sample[]>(demoMode ? scenes.slice(0, 3) : [])
  const [index, setIndex] = useState(Number(localStorage.getItem('kaputt.scene') || 0))
  const [photo, setPhoto] = useState<Blob>()
  const [scene, setScene] = useState<Sample>()
  const [point, setPoint] = useState<Point>()
  const [preview, setPreview] = useState<Preview>()
  const [choice, choose] = useState(0)
  const [title, edit] = useState('')
  const [busy, wait] = useState('')
  const [error, warn] = useState('')
  const [modal, open] = useState('')
  const [accuracy, setAccuracy] = useState(0)
  const request = useRef(0)
  const src = usePhoto(photo)
  const available = samples[index % samples.length]
  const candidate = preview?.choices[choice]
  const gallery = () => go(fieldPath('/reports'))
  useEffect(() => {
    if (demoMode) {
      listDemo()
        .then((rows) => setSamples(scenes.filter((s) => !rows.some((r) => r.sample === s.photo))))
        .catch((e) => warn(String(e)))
      return
    }
    if (!previewEnabled) return
    api<Sample[]>('/api/samples')
      .then(setSamples)
      .catch(() => {})
  }, [])
  function next() {
    const i = (index + 1) % samples.length
    setIndex(i)
    localStorage.setItem('kaputt.scene', String(i))
  }
  function locate() {
    const id = ++request.current
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => {
        if (request.current === id) {
          setPoint({ lat: coords.latitude, lng: coords.longitude })
          setAccuracy(coords.accuracy)
        }
      },
      () => {},
      { enableHighAccuracy: true, timeout: 9000 },
    )
  }
  function reset() {
    request.current++
    setPhoto(undefined)
    setPoint(undefined)
    setScene(undefined)
    setPreview(undefined)
    setAccuracy(0)
    warn('')
    edit('')
    choose(0)
  }
  function body(data: Blob) {
    const f = new FormData()
    f.set('photo', data, 'issue.jpg')
    f.set('citizen_id', getCitizenId())
    return f
  }
  async function analyze(file: Blob, s?: Sample, hint = '') {
    if (demoMode || !previewEnabled) {
      const department = s ? sampleTeams[s.category as keyof typeof sampleTeams] : undefined
      setPreview({
        dangerous: false,
        choices: (s?.candidates || ['']).map((title) => ({ title, department })),
      })
      choose(0)
      edit(hint || s?.candidates[0] || '')
      return
    }
    wait('Looking at the photo')
    warn('')
    const f = body(file)
    if (s) f.set('sample', String(s.photo))
    if (hint) f.set('text', hint)
    try {
      const p = await api<Preview>('/api/reports/preview', { method: 'POST', body: f })
      setPreview(p)
      choose(0)
      edit(hint || p.choices[0]?.title || '')
      if (!p.choices.length) warn('No public issue detected. Try a different angle.')
    } catch (e) {
      warn(String(e))
    } finally {
      wait('')
    }
  }
  async function send() {
    if (!point || accuracy > 100) {
      open('location')
      return
    }
    if (!candidate || !photo || busy) return
    wait('Sending report')
    warn('')
    const f = body(photo)
    f.set('lat', String(point.lat))
    f.set('lng', String(point.lng))
    if (candidate.selection) {
      f.set('selection', candidate.selection)
      f.set('title', title)
    }
    if (title) f.set('text', title)
    try {
      const result: Pick<SubmitResult, 'report' | 'message' | 'emergency'> = demoMode
        ? await submitDemo(photo, title, point, scene)
        : await api<SubmitResult>('/api/reports', { method: 'POST', body: f })
      if (!result.report) {
        warn(result.message)
        return
      }
      if (scene && !demoMode) next()
      go(fieldPath('/reports/' + result.report.id), {
        replace: true,
        state: { message: result.message, emergency: result.emergency },
      })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'expired') {
        await analyze(photo, scene, title)
        warn('Suggestion refreshed. Check before sending.')
      } else warn(String(e))
    } finally {
      wait('')
    }
  }
  if (!photo)
    return (
      <>
        <Camera
          key={index}
          sample={available?.photo}
          message={
            demoMode
              ? available
                ? 'Device demo · Swipe left for another photo'
                : 'Device demo · Photos stay in this browser'
              : available
                ? undefined
                : previewEnabled
                  ? 'Photos are uploaded for suggestions'
                  : 'Kaputt classifies the photo when you send'
          }
          cycle={next}
          exit={gallery}
          top={
            <button className="pill" onClick={() => open('role')}>
              Kaputt
            </button>
          }
          shot={(file, demo) => {
            const s = demo ? available : undefined
            setPhoto(file)
            setScene(s)
            if (s) setPoint(s)
            else locate()
            void analyze(file, s)
          }}
        />
        {modal === 'role' && (
          <Sheet close={() => open('')}>
            <h2>Kaputt</h2>
            <p>
              {demoMode
                ? 'Device demo · Photos and jobs stay in this browser.'
                : previewEnabled
                  ? 'Photos are uploaded for suggestions.'
                  : 'Kaputt classifies your photo when you send it.'}{' '}
              Reports go to simulated departments.
            </p>
            <button className="primary" onClick={gallery}>
              My reports
            </button>
            <a href={fieldPath('/worker')}>Worker</a>
            <a href={demoMode ? '/' : '/?demo=1'}>{demoMode ? 'Exit demo' : 'Try device demo'}</a>
          </Sheet>
        )}
      </>
    )
  const change = () => {
    const i = (choice + 1) % preview!.choices.length
    choose(i)
    edit(preview!.choices[i].title)
  }
  const previous = !!candidate && preview!.choices.length > 1
  const location =
    scene?.place ||
    (point
      ? accuracy > 100
        ? 'Check location'
        : point.lat.toFixed(4) + ', ' + point.lng.toFixed(4)
      : 'Set location')
  return (
    <>
      <Deck
        mode={busy === 'Sending report' ? 'draft sending' : 'draft'}
        busy={busy}
        moves={{
          up: ['Reports', gallery],
          down: ['Retake', reset],
          right: candidate
            ? [
                'Send',
                send,
                <div key="send" className="peek">
                  <Icon id="send" />
                  Send
                </div>,
              ]
            : undefined,
          left: previous
            ? [
                'Next guess',
                change,
                <div key="guess" className="peek">
                  <Icon id="retry" />
                  {preview!.choices[(choice + 1) % preview!.choices.length].title}
                </div>,
              ]
            : undefined,
        }}
      >
        <div className="movingPhoto">
          <Photo src={src} />
          <div className="shade" />
        </div>
        <header>
          <Tool style="center" icon="camera" label="Retake" action={reset} />
        </header>
        {error && (
          <div className="toast" role="alert">
            {error}
          </div>
        )}
        {preview?.dangerous && (
          <div className="alert toast">
            Potential danger · Keep your distance. <a href="tel:112">Call 112 in an emergency</a>
          </div>
        )}
        {candidate ? (
          <>
            <div className="sides">
              {previous ? <Tool label="Next guess" icon="retry" action={change} /> : <span />}
              <Tool icon="send" label="Send report" action={send} />
            </div>
            <div className="caption">
              <h1>
                <button onClick={() => open('title')}>{title || 'Add a note'}</button>
              </h1>
              <button className="meta" disabled={!!scene} onClick={() => open('location')}>
                {!scene && <Icon id="pin" />}
                {location}
                {candidate.department ? ' · ' + team(candidate.department) : ''}
              </button>
            </div>
          </>
        ) : (
          !busy && (
            <div className="caption">
              <button className="primary" onClick={() => (preview ? reset() : analyze(photo, scene))}>
                {preview ? 'Retake' : 'Try again'}
              </button>
            </div>
          )
        )}
        <footer>
          <Tool style="center" icon="grid" label="My reports" action={gallery} />
        </footer>
      </Deck>
      {modal === 'title' && (
        <Sheet close={() => open('')}>
          <h2>Edit report</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const t = String(new FormData(e.currentTarget).get('title')).trim()
              if (!t) return
              edit(t)
              open('')
              if (!demoMode && previewEnabled && !scene && t !== title) void analyze(photo, undefined, t)
            }}
          >
            <input
              aria-label="Issue title"
              name="title"
              autoFocus
              defaultValue={title}
              required
              maxLength={100}
            />
            <button className="primary">Save</button>
          </form>
        </Sheet>
      )}
      {modal === 'location' && (
        <Location
          point={point}
          pick={(p) => {
            request.current++
            setPoint(p)
            setAccuracy(0)
            open('')
          }}
          close={() => open('')}
        />
      )}
    </>
  )
}
