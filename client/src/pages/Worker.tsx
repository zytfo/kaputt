import { useState } from 'react'
import {
  demoMode,
  type FieldReport as ReportDetail,
  type FieldReport as ReportSummary,
} from '../api/field'
import { api } from '../api/client'
import { listDemo, workerAction } from '../api/demo'
import { Camera } from '../../field/Camera'
import { Deck, Tool, Photo, Pair, Sheet, Icon, Actions, Tile } from '../../field/UI'
import { team, teams, nameOf, place, time, usePhoto, useRefresh } from '../../field/helpers'

const label = {
  new: 'Incoming',
  routed: 'Open',
  in_progress: 'Working',
  resolved: 'Awaiting confirmation',
  verified: 'Done',
  rejected: 'Declined',
}
function rank(r: ReportSummary) {
  if (r.status === 'in_progress') return r.review_note ? 0 : 1
  return r.status === 'routed' ? 2 : r.status === 'resolved' ? 3 : 4
}
const groups = ['Returned', 'Working', 'Open', 'Awaiting confirmation', 'History']
export default function Worker() {
  const [filter, filterBy] = useState(localStorage.getItem('kaputt.team') || '')
  const [focus, show] = useState<number | undefined>(
    () => Number(new URLSearchParams(location.search).get('job')) || undefined,
  )
  const [mode, view] = useState<'job' | 'queue' | 'camera' | 'proof' | 'compare'>('job')
  const [modal, open] = useState(''),
    [busy, wait] = useState(''),
    [error, warn] = useState('')
  const [draft, setDraft] = useState<{ blob: Blob; attempt: string; id: number }>()
  const src = usePhoto(draft?.blob)
  const path = '/api/worker/reports'
  const list = useRefresh(
    () =>
      demoMode
        ? listDemo().then((rows) => rows.filter((j) => !filter || j.department === filter))
        : api<ReportSummary[]>(path + '?limit=500' + (filter ? '&department=' + filter : '')),
    filter,
    !busy && mode !== 'camera' && mode !== 'proof',
  )
  const jobs = [...(list.value || [])].sort((a, b) => rank(a) - rank(b))
  const r = jobs.find((j) => j.id === focus) || jobs[0]
  function queue() {
    open('')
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
      {demoMode ? 'Worker · Demo' : 'Worker'}
      <Icon id="compare" />
    </button>
  )
  const options = modal === 'menu' && (
    <Sheet close={() => open('')}>
      <h2>Kaputt · Worker</h2>
      <p>{demoMode ? 'Demo jobs on this device' : 'Assigned service area'}</p>
      <select
        aria-label="Department"
        value={filter}
        onChange={(e) => {
          const code = e.target.value
          localStorage.setItem('kaputt.team', code)
          filterBy(code)
          list.setValue([])
          show(undefined)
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
      <a className="primary" href={demoMode ? '/?demo=1' : '/'}>
        Reporter
      </a>
      {demoMode && <a href="/">Exit demo</a>}
    </Sheet>
  )
  if (mode === 'queue' || !r)
    return (
      <>
        <main className="queue">
          <div className="toolbar">
            <h2>Work queue</h2>
            {menu}
          </div>
          {filter && <p>{team(filter)}</p>}
          {list.error && <p role="alert">{list.error}</p>}
          {!r && (
            <div className="middle">
              <Icon id="grid" />
              <h2>{!list.value ? 'Connecting…' : 'No jobs yet'}</h2>
              <p>New reports will appear here.</p>
              <a className="pill" href={demoMode ? '/?demo=1' : '/'}>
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
  const available = r.status === 'routed',
    working = r.status === 'in_progress'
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
    const data = new FormData()
    if (status === 'proof') {
      if (!draft || draft.id !== r.id) return
      data.set('photo', draft.blob, 'after.jpg')
      data.set('attempt', draft.attempt)
    }
    wait(status === 'proof' ? 'Sending proof' : status === 'in_progress' ? 'Taking job' : 'Updating job')
    warn('')
    open('')
    try {
      const result = demoMode
        ? await workerAction(r.id, status === 'proof' ? draft : undefined)
        : await api<ReportDetail>(path + '/' + r.id + (status === 'proof' ? '/proof' : '/claim'), {
            method: 'POST',
            body: status === 'proof' ? data : undefined,
          })
      list.setValue((rows) => rows?.map((j) => (j.id === r.id ? result : j)))

      job(r.id)
    } catch (e) {
      warn(String(e))
    } finally {
      wait('')
    }
  }
  if (mode === 'camera')
    return (
      <Camera
        after
        sample={r.sample ?? undefined}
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
        <Pair key={draft?.attempt || r.id} job={r} after={proof ? src : after!} />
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
        <Photo src={after || r.photo_before_url} />
        <div className="shade" />
        <header>
          {menu}
          <Tool icon="grid" label="Work queue" action={queue} />
        </header>
        <div className="caption">
          <span className="tag">{r.review_note && working ? 'Returned' : label[r.status]}</span>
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
          {working && r.review_note && <p className="note">{r.review_note}</p>}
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
          {r.review_note && <p>{r.review_note}</p>}
        </Sheet>
      )}
    </>
  )
}
