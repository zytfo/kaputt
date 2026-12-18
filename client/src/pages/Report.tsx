import { Fullscreen } from '../../field/Fullscreen'
import { lazy, Suspense, useEffect, useState, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError, type Schemas, type SubmitResult } from '../api/client'
import { getCitizenId } from '../citizen'
import { photoTime, reportText, type PhotoInfo } from '../../field/metadata'
import { Camera } from '../../field/Camera'
import { Deck, Icon, Photo, Sheet, Tool } from '../../field/UI'
import { team, usePhoto } from '../../field/helpers'
import { MapContainer, TileLayer, CircleMarker, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { useLocationFix, localPinEnabled, tabPin, rememberPin, type Point } from './useLocationFix'
import { demoMode, fieldPath, type Preview } from '../api/field'
import { supportsPreview, samplePreview, previewPhoto, matchTestPhoto } from '../api/preview'
import scenes from '../../field/samples.json'
type Sample = (typeof scenes)[number]
import { submitDemo, listDemo } from '../api/demo'
const VoiceCall = lazy(() => import('./VoiceCall'))
function FitMap() {
  const map = useMap()
  useEffect(() => {
    const fix = () => map.invalidateSize()
    const observer = new ResizeObserver(fix)
    observer.observe(map.getContainer())
    const frame = requestAnimationFrame(fix)
    const timer = window.setTimeout(fix, 250)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [map])
  return null
}
function Pin({ onPick }: { onPick: (p: Point) => void }) {
  const map = useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) })
  useEffect(() => {
    // Leaflet initializes before the native dialog opens, sometimes at 0 × 0.
    const resize = new ResizeObserver(() => map.invalidateSize({ animate: false }))
    resize.observe(map.getContainer())
    return () => resize.disconnect()
  }, [map])
  return null
}
function Location({ fix, close }: { fix: ReturnType<typeof useLocationFix>; close: () => void }) {
  const { point, problem, finding, locate, pick, accuracy } = fix
  const [manual, setManual] = useState<Point>()
  const p = manual || point
  return (
    <Sheet close={close}>
      <h2>Where is it?</h2>
      <button
        className="pill"
        disabled={finding}
        onClick={() => {
          locate(() => setManual(undefined))
        }}
      >
        <Icon id="pin" />
        {finding ? 'Finding location…' : 'Use my location'}
      </button>
      <p role="status">
        {manual
          ? 'Pin placed. Tap again to move it.'
          : problem
            ? problem + ' Tap the map to set a pin.'
            : accuracy > 100
              ? 'Approximate location. Check the pin.'
              : 'Tap the map to place the pin.'}
      </p>
      <MapContainer
        key={point?.lat + ',' + point?.lng}
        center={point || [48.208, 16.372]}
        zoom={point ? 16 : 13}
        style={{ height: '34dvh', width: '100%' }}
      >
        <FitMap />
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="© OpenStreetMap contributors"
        />
        <Pin
          onPick={(point) => {
            fix.stopFinding()
            setManual(point)
          }}
        />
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
          const selected = { lat: Number(f.get('lat')), lng: Number(f.get('lng')) }
          if (localPinEnabled && !demoMode) rememberPin(f.has('reusePin') ? selected : undefined)
          pick(selected)
          close()
        }}
      >
        <div className="coords" key={p?.lat + ',' + p?.lng}>
          {(['lat', 'lng'] as const).map((k) => (
            <input
              key={k}
              name={k}
              placeholder={k === 'lat' ? 'Latitude' : 'Longitude'}
              aria-label={k === 'lat' ? 'Latitude' : 'Longitude'}
              onChange={fix.stopFinding}
              required
              type="number"
              step="any"
              min={k === 'lat' ? -90 : -180}
              max={k === 'lat' ? 90 : 180}
              defaultValue={p?.[k].toFixed(6)}
            />
          ))}
        </div>
        {localPinEnabled && !demoMode && (
          <label className="reusePin">
            <input type="checkbox" name="reusePin" defaultChecked={!!tabPin()} />
            Reuse this pin in this tab
          </label>
        )}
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
  const [metadata, setMetadata] = useState<PhotoInfo>()
  const [scene, setScene] = useState<Sample>()
  const fix = useLocationFix()
  const { point, accuracy, finding, problem } = fix
  const [voice, setVoice] = useState<boolean>()
  const [remote, setRemote] = useState<boolean>()
  const capability = useRef<Promise<boolean> | undefined>(undefined)
  const analysis = useRef<AbortController | undefined>(undefined)
  const [notice, setNotice] = useState('')
  const [retry, setRetry] = useState(false)
  const [preview, setPreview] = useState<Preview>()
  const [choice, choose] = useState(0)
  const [title, edit] = useState('')
  const [busy, wait] = useState('')
  const [error, warn] = useState('')
  const [modal, open] = useState('')
  const src = usePhoto(photo)
  const available = samples[index % samples.length]
  const candidate = preview?.choices[choice]
  const canSend = !!preview
  const gallery = () => go(fieldPath('/reports'))
  useEffect(() => {
    if (demoMode) {
      listDemo()
        .then((rows) => setSamples(scenes.filter((s) => !rows.some((r) => r.sample === s.photo))))
        .catch((e) => warn(String(e)))
      return
    }
    let active = true
    let pending: AbortController | undefined
    const checkVoice = async () => {
      if (document.hidden || pending) return
      const controller = new AbortController()
      pending = controller
      const timer = setTimeout(() => controller.abort(), 6000)
      const status = await api<Schemas['VoiceStatus']>('/api/voice/status', {
        signal: controller.signal,
        cache: 'no-store',
      }).catch(() => undefined)
      clearTimeout(timer)
      pending = undefined
      if (active) setVoice(status?.show_and_tell === true)
    }
    void checkVoice()
    const refresh = setInterval(checkVoice, 30000)
    document.addEventListener('visibilitychange', checkVoice)
    capability.current ??= supportsPreview()
    capability.current.then((enabled) => {
      if (active) setRemote(enabled)
    })
    return () => {
      document.removeEventListener('visibilitychange', checkVoice)
      clearInterval(refresh)
      pending?.abort()
      active = false
    }
  }, [])
  function cancelPreview() {
    analysis.current?.abort()
    analysis.current = undefined
  }
  useEffect(() => cancelPreview, [])
  function next() {
    const i = (index + 1) % samples.length
    setIndex(i)
    localStorage.setItem('kaputt.scene', String(i))
  }
  function reset() {
    cancelPreview()
    fix.pick()
    setPhoto(undefined)
    setMetadata(undefined)
    setScene(undefined)
    setPreview(undefined)
    setNotice('')
    setRetry(false)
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
    cancelPreview()
    const controller = new AbortController()
    analysis.current = controller
    setNotice('')
    setRetry(false)
    setPreview(undefined)
    warn('')
    choose(0)
    let result: Preview | undefined
    let failed = false
    let limited = false
    if (s) result = samplePreview(s)
    else if (!demoMode && (await capability.current)) {
      if (controller.signal.aborted) return
      const timer = setTimeout(() => controller.abort(), 15000)
      try {
        result = await previewPhoto(file, controller.signal, hint)
      } catch (e) {
        failed = true
        limited = e instanceof ApiError && e.status === 429
      } finally {
        clearTimeout(timer)
      }
    }
    function stale() {
      return analysis.current !== controller
    }
    if (stale()) return
    if (!result) result = await matchTestPhoto(file).catch(() => undefined)
    if (stale()) return
    if (!result?.choices.length) {
      setRetry(failed)
      setNotice(
        result
          ? 'No issue detected. Describe it or retake.'
          : limited
            ? 'Preview limit reached. Retry in a minute.'
            : failed
              ? 'Preview unavailable'
              : demoMode
                ? 'No matching demo photo'
                : 'Photo will be checked when you send',
      )
      result ??= { dangerous: false, choices: [] }
    }
    setPreview(result)
    edit(hint || result.choices[0]?.title || '')
  }
  async function send() {
    if (!point || accuracy > 100) {
      open('location')
      return
    }
    if (!canSend || !photo || busy) return
    wait('Sending report')
    warn('')
    const f = body(photo)
    f.set('lat', String(point.lat))
    f.set('lng', String(point.lng))
    const note = reportText(title, metadata?.taken)
    if (note) f.set('text', note)
    try {
      const result: Pick<SubmitResult, 'report' | 'message' | 'emergency'> = demoMode
        ? await submitDemo(photo, title, point, scene, note)
        : await api<SubmitResult>('/api/reports', { method: 'POST', body: f })
      if (!result.report) {
        warn(result.message)
        return
      }
      go(fieldPath('/reports/' + result.report.id), {
        replace: true,
        state: { message: result.message, emergency: result.emergency },
      })
    } catch (e) {
      warn(String(e))
    } finally {
      wait('')
    }
  }
  if (modal === 'voiceLocation') return <Location fix={fix} close={() => open('voice')} />
  if (modal === 'voice')
    return (
      <Suspense fallback={<div className="loading">Preparing call…</div>}>
        <VoiceCall
          photo={photo}
          taken={metadata?.taken}
          fix={fix}
          changeLocation={() => open('voiceLocation')}
          close={() => {
            if (!photo) fix.pick()
            open('')
          }}
        />
      </Suspense>
    )
  const talk = voice && (
    <button
      className="pill"
      onClick={() => {
        if (!photo) fix.start()
        open('voice')
      }}
    >
      <Icon id="mic" /> Talk to agent
    </button>
  )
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
              : remote === false
                ? 'Review your photo before sending'
                : 'Photos are uploaded for suggestions'
          }
          cycle={next}
          landing={!demoMode}
          voice={
            voice === undefined && !demoMode ? (
              <span className="pill offline">Checking agent…</span>
            ) : (
              talk
            )
          }
          exit={gallery}
          top={
            <button className="pill" onClick={() => open('role')}>
              Kaputt
            </button>
          }
          onCaptureStart={demoMode ? () => fix.locate() : fix.start}
          shot={(file, demo, info) => {
            const s = demo ? available : undefined
            setPhoto(file)
            setScene(s)
            setMetadata(info)
            if (s) fix.pick(s)
            else if (info) fix.pick(info.point ?? (demoMode ? undefined : tabPin()))
            void analyze(file, s)
          }}
        />
        {modal === 'role' && (
          <Sheet close={() => open('')}>
            <h2>Kaputt</h2>
            <p>
              {demoMode
                ? 'Device demo · Photos and jobs stay in this browser.'
                : remote !== false
                  ? 'Photos are uploaded for suggestions.'
                  : 'Kaputt classifies your photo when you send it.'}{' '}
              Reports go to simulated departments.
            </p>
            <button className="primary" onClick={gallery}>
              My reports
            </button>
            {!demoMode && <Link to="/city">Vienna repair times</Link>}
            <Link to={fieldPath('/worker')}>Worker</Link>
            <Fullscreen close={() => open('')} />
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
  const saved = !demoMode && localPinEnabled && point ? tabPin() : undefined
  const photoPin = metadata?.point && metadata.point === point
  const usingPin = saved && saved.lat === point?.lat && saved.lng === point?.lng
  const location =
    scene?.place ||
    (point
      ? accuracy > 100
        ? 'Check location'
        : (photoPin ? 'Photo · ' : usingPin ? 'Saved pin · ' : '') +
          point.lat.toFixed(4) +
          ', ' +
          point.lng.toFixed(4)
      : finding
        ? 'Finding location…'
        : problem
          ? 'Set pin on map'
          : metadata
            ? 'Set photo location'
            : 'Set location')
  return (
    <>
      <Deck
        mode={busy === 'Sending report' ? 'draft sending' : 'draft'}
        busy={busy}
        moves={{
          up: ['Reports', gallery],
          down: ['Retake', reset],
          right: canSend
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
          <Tool icon="camera" style={talk ? '' : 'center'} label="Retake" action={reset} />
          {talk}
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
        {canSend ? (
          <>
            <div className="sides">
              {previous ? <Tool label="Next guess" icon="retry" action={change} /> : <span />}
              <Tool icon="send" label="Send report" action={send} />
            </div>
            <div className="caption">
              {notice && (
                <p role="status">
                  {notice}
                  {retry && (
                    <button className="pill" onClick={() => analyze(photo, scene, title)}>
                      Retry
                    </button>
                  )}
                </p>
              )}
              <h1>
                <button onClick={() => open('title')}>{title || 'Add a note'}</button>
              </h1>
              {metadata?.taken && <small title={metadata.taken}>{photoTime(metadata.taken)}</small>}
              <button className="meta" disabled={!!scene} onClick={() => open('location')}>
                {!scene && <Icon id="pin" />}
                {location}
                {candidate?.department && title === candidate.title
                  ? ' · ' + team(candidate.department)
                  : ''}
              </button>
            </div>
          </>
        ) : (
          <div className="caption" role="status">
            <h1>Checking photo…</h1>
          </div>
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
              if (t !== title) {
                setNotice('')
                setRetry(false)
              }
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
      {modal === 'location' && <Location fix={fix} close={() => open('')} />}
    </>
  )
}
