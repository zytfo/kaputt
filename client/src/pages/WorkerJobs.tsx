import { Link } from 'react-router-dom'
import { Fullscreen } from '../../field/Fullscreen'
import { useState } from 'react'
import { demoMode, fieldPath, type FieldReport } from '../api/field'
import { api, ApiError, type ReportDetail } from '../api/client'
import { claimJob, listJobs, submitProof, type WorkerJob } from '../api/worker'
import { listDemo, workerAction } from '../api/demo'
import { Camera } from '../../field/Camera'
import { Cover, Deck, Tool, Photo, Pair, Sheet, Icon, Actions, Tile } from '../../field/UI'
import { team, teams, nameOf, place, time, usePhoto, useRefresh } from '../../field/helpers'

const label = {
  new: 'Incoming',
  routed: 'Open',
  in_progress: 'Working',
  resolved: 'Awaiting confirmation',
  verified: 'Done',
  rejected: 'Declined',
}
type Task = FieldReport | WorkerJob
function returned(r: Task) {
  return 'review' in r ? r.review.state === 'returned' : !!r.review_note
}
function rank(r: Task) {
  if (r.status === 'in_progress') return returned(r) ? 0 : 1
  return r.status === 'routed' ? 2 : r.status === 'resolved' ? 3 : 4
}
const groups = ['Returned', 'Working', 'Open', 'Awaiting confirmation', 'History']
// A completed job drops out of GET /worker/reports. Never silently replace an
// open card with a different job, especially while someone is swiping.
function DepartedJob({ id, back }: { id: number; back: () => void }) {
  const { value, error } = useRefresh(() => api<ReportDetail>('/api/reports/' + id), String(id))
  const done = value?.status === 'verified'
  return (
    <Deck moves={{ up: ['Queue', back] }}>
      <Photo src={done ? value.photo_after_url || value.photo_before_url : null} />
      <div className="shade" />
      <div className="middle">
        {done && (
          <div className="badge verified">
            <Icon id="check" />
          </div>
        )}
        <h2>{done ? 'Done' : value || error ? 'Job no longer in your queue' : 'Checking job…'}</h2>
        <button className="pill" onClick={back}>
          Work queue
        </button>
      </div>
      {done && (
        <div className="caption">
          <h1>{nameOf(value)}</h1>
          <p>{place(value)}</p>
        </div>
      )}
    </Deck>
  )
}

export default function WorkerJobs() {
  const filterKey = demoMode ? 'kaputt.team' : 'kaputt.worker.department'
  const [filter, filterBy] = useState(localStorage.getItem(filterKey) || '')
  const [focus, show] = useState<number | undefined>(
    () => Number(new URLSearchParams(location.search).get('job')) || undefined,
  )
  const [mode, view] = useState<'job' | 'queue' | 'camera' | 'proof' | 'compare'>(
    demoMode || focus ? 'job' : 'queue',
  )
  const [modal, open] = useState(''),
    [busy, wait] = useState(''),
    [error, warn] = useState('')
  const [draft, setDraft] = useState<{ blob: Blob; attempt: string; id: number }>()
  const src = usePhoto(draft?.blob)
  const list = useRefresh<Task[]>(
    () =>
      !demoMode
        ? listJobs(filter)
        : listDemo().then((rows) => rows.filter((j) => !filter || j.department === filter)),
    filter,
    !busy && mode !== 'camera' && mode !== 'proof',
  )
  const jobs = [...(list.value || [])].sort((a, b) => rank(a) - rank(b))
  const r = jobs.find((j) => j.id === focus) || (demoMode ? jobs[0] : undefined)
  const reviewNote = r && ('review' in r ? r.review.note : r.review_note)
  function queue() {
    open('')
    show(undefined)
    view('queue')
    warn('')
    setDraft(undefined)
  }
  function job(id: number) {
    show(id)
    view('job')
    warn('')
    setDraft(undefined)
  }
  const menu = (
    <button className="pill" onClick={() => open('menu')}>
      Worker · {demoMode ? 'Demo' : 'Live'}
      <Icon id="compare" />
    </button>
  )
  const options = modal === 'menu' && (
    <Sheet close={() => open('')}>
      <h2>Kaputt · Worker</h2>
      <p>{demoMode ? 'Demo jobs on this device' : 'Jobs you take are linked to this browser.'}</p>
      <select
        aria-label="Department"
        value={filter}
        onChange={(e) => {
          const code = e.target.value
          localStorage.setItem(filterKey, code)
          filterBy(code)
          list.setValue([])
          queue()
        }}
      >
        <option value="">All departments</option>
        {Object.entries(teams).map(([id, t]) => (
          <option key={id} value={id}>
            {id} · {t}
          </option>
        ))}
      </select>
      <button onClick={queue}>Work queue</button>
      <Link className="primary" to={fieldPath('/')}>
        Reporter
      </Link>
      <Fullscreen close={() => open('')} />
      {demoMode ? (
        <a href="/worker">Live work queue</a>
      ) : (
        <>
          <Link to="/worker/reports">Browse public reports</Link>
          <a href="/worker?demo=1">Try worker demo</a>
        </>
      )}
    </Sheet>
  )
  if (!demoMode && mode !== 'queue' && focus && list.value && !r)
    return <DepartedJob key={focus} id={focus} back={queue} />
  if (mode === 'queue' || !r)
    return (
      <>
        <main className="queue">
          <div className="toolbar">
            <h2>Work queue</h2>
            {menu}
          </div>
          {filter && <p>{team(filter)}</p>}
          {(error || list.error) && <p role="alert">{error || list.error}</p>}
          {!jobs.length && !list.error && (
            <div className="middle">
              <Icon id="grid" />
              <h2>{!list.value ? 'Connecting…' : 'No jobs yet'}</h2>
              <p>New reports will appear here.</p>
              <a className="pill" href={fieldPath('/')}>
                Open reporter
              </a>
            </div>
          )}
          {groups.map((title, i) => {
            const rows = jobs.filter((j) => rank(j) === i)
            return rows.length ? (
              <section key={i}>
                <h3>
                  {title} <small>{rows.length}</small>
                </h3>
                <div className="workTiles">
                  {rows.map((j) => (
                    <Tile key={j.id} job={j} open={() => job(j.id)} />
                  ))}
                </div>
              </section>
            ) : null
          })}
        </main>
        {options}
      </>
    )
  const available =
      r.status === 'routed' &&
      r.severity !== 'urgent' &&
      (demoMode || ('assignment' in r && r.assignment === 'available')),
    working = r.status === 'in_progress' && (demoMode || ('assignment' in r && r.assignment === 'mine'))
  const after = ['verified', 'resolved'].includes(r.status) ? r.photo_after_url : null
  function capture() {
    show(r.id)
    view('camera')
    warn('')
    setDraft(undefined)
  }
  function skip() {
    const next = jobs.findIndex((j) => j.id === r.id) + 1
    if (available && jobs[next]?.status === 'routed') job(jobs[next].id)
    else queue()
  }
  async function update(status: 'in_progress' | 'proof') {
    if (busy) return
    if (status === 'proof' && (!draft || draft.id !== r.id)) return
    wait(status === 'proof' ? 'Sending proof' : 'Taking job')
    warn('')
    open('')
    try {
      const result = demoMode
        ? await workerAction(r.id, status === 'proof' ? draft : undefined)
        : status === 'proof'
          ? await submitProof(r.id, draft!)
          : await claimJob(r.id)
      list.setValue((rows) => rows?.map((j) => (j.id === r.id ? result : j)))

      job(r.id)
    } catch (e) {
      if (!demoMode && e instanceof ApiError && [403, 404, 409].includes(e.status)) {
        queue()
        list.setValue((rows) => rows?.filter((j) => j.id !== r.id))
        warn(
          e.code === 'already_claimed'
            ? 'Another worker took this job.'
            : 'This job changed. Check the queue.',
        )
      } else warn(String(e))
    } finally {
      wait('')
    }
  }
  if (mode === 'camera')
    return (
      <Camera
        after
        sample={'sample' in r ? (r.sample ?? undefined) : undefined}
        reference={r.photo_before_url}
        exit={() => job(r.id)}
        shot={(blob) => {
          setDraft({ id: r.id, attempt: crypto.randomUUID(), blob })
          view('proof')
        }}
      />
    )
  const proof = mode === 'proof'
  if (proof || (mode === 'compare' && after)) {
    const accept = () => update('proof')
    return (
      <Deck
        busy={busy}
        moves={{
          left: proof ? ['Retake', capture] : undefined,
          right: proof ? ['Send proof', accept] : undefined,
          up: proof ? undefined : ['Queue', queue],
        }}
      >
        <Pair key={draft?.attempt || r.id} readOnly={!proof} job={r} after={proof ? src : after!} />
        <header>
          <Tool icon="back" label="Back to job" action={() => job(r.id)} />
        </header>
        {proof && (
          <Actions left="Retake" right="Send proof" cancel={capture} accept={accept} icon="send" />
        )}
        {error && <div className="toast alert">{error}</div>}
      </Deck>
    )
  }
  const accept = () => (available ? update('in_progress') : capture())
  const right = available ? 'Take job' : 'After photo'
  const compare = () => {
    show(r.id)
    view('compare')
  }
  return (
    <>
      <Deck
        key={r.id}
        busy={busy}
        moves={{
          up: ['Queue', queue],
          left: [available ? 'Skip' : 'Queue', skip],
          right: available || working ? [right, accept] : after ? ['Compare', compare] : undefined,
        }}
      >
        <Cover point={r} src={after || r.photo_before_url} />
        <div className="shade" />
        <header>
          {menu}
          <Tool icon="grid" label="Work queue" action={queue} />
        </header>
        <div className="caption">
          <span className="tag">{returned(r) && working ? 'Returned' : label[r.status]}</span>
          <h1>
            <button
              onClick={() => {
                show(r.id)
                open('details')
              }}
            >
              {nameOf(r)}
            </button>
          </h1>
          <p>{time(r.created_at)}</p>
          <button
            className="meta"
            onClick={() => {
              show(r.id)
              open('details')
            }}
          >
            {place(r)} · {team(r.department)}
          </button>
          {working && reviewNote && <p className="note">{reviewNote}</p>}
        </div>
        {available || working ? (
          <Actions
            left={available ? 'Skip' : 'Queue'}
            right={right}
            accept={accept}
            cancel={skip}
            icon={available ? 'check' : 'camera'}
          />
        ) : (
          <footer>
            <button onClick={queue}>
              <Icon id="left" />
              Queue
            </button>
            {demoMode && r.status === 'resolved' && (
              <a className="primary" href={'/reports/' + r.id + '/confirm?demo=1'}>
                Review as reporter
              </a>
            )}
            {after && (!demoMode || r.status !== 'resolved') && (
              <button className="primary" onClick={compare}>
                Compare
                <Icon id="compare" />
              </button>
            )}
          </footer>
        )}
        {(error || list.error) && <div className="toast alert">{error || list.error}</div>}
      </Deck>
      {options}
      {modal === 'details' && (
        <Sheet close={() => open('')}>
          <h2>{nameOf(r)}</h2>
          <p>
            {r.address} · {team(r.department)}
          </p>
          <a
            className="primary"
            href={'https://maps.apple.com/?daddr=' + r.lat + ',' + r.lng}
            target="_blank"
            rel="noreferrer"
          >
            Directions
            <Icon id="pin" />
          </a>
          <p>{r.description_ai}</p>
          {reviewNote && <p>{reviewNote}</p>}
        </Sheet>
      )}
    </>
  )
}
