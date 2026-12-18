import { Link } from 'react-router-dom'
import { Fullscreen } from '../../field/Fullscreen'
import { useEffect, useRef, useState } from 'react'
import { contributions } from '../api/contributions'
import { useLocationFix } from './useLocationFix'
import WorkQueue from './WorkQueue'
import { distance, returned, returnLabel, sectionOf, sortJobs, type Task } from './workOrder'
import { demoMode, fieldPath } from '../api/field'
import { ApiError } from '../api/client'
import { claimJob, submitProof } from '../api/worker'
import { listDemo, workerAction } from '../api/demo'
import { Camera } from '../../field/Camera'
import { Cover, Deck, Tool, Pair, Sheet, Icon, Actions } from '../../field/UI'
import {
  team,
  teams,
  nameOf,
  place,
  time,
  usePhoto,
  useRefresh,
  usePageSize,
} from '../../field/helpers'

const label = {
  new: 'Incoming',
  routed: 'Open',
  in_progress: 'Working',
  resolved: 'Awaiting confirmation',
  verified: 'Done',
  rejected: 'Declined',
}
export default function WorkerJobs() {
  const filterKey = demoMode ? 'kaputt.team' : 'kaputt.worker.department'
  const [filter, filterBy] = useState(localStorage.getItem(filterKey) || '')
  const [focus, show] = useState<number | undefined>(
    () => Number(new URLSearchParams(location.search).get('job')) || undefined,
  )
  const [mode, view] = useState<'job' | 'queue' | 'camera' | 'proof' | 'compare'>(
    focus ? 'job' : 'queue',
  )
  const [modal, open] = useState(''),
    [busy, wait] = useState(''),
    [error, warn] = useState('')
  const [draft, setDraft] = useState<{ blob: Blob; attempt: string; id: number }>()
  const src = usePhoto(draft?.blob)
  const [history] = useState(() => (demoMode ? undefined : contributions()))
  const [section, select] = useState(0)
  const [page, turn] = useState(0)
  const size = usePageSize()
  const fix = useLocationFix()
  const waiting = useRef(new Set<number>())
  const [matched, celebrate] = useState<number>()
  const [attempt, retry] = useState(0)
  const list = useRefresh<Task[]>(
    () =>
      history
        ? history.load(filter)
        : listDemo().then((rows) => rows.filter((j) => !filter || j.department === filter)),
    filter + '/' + attempt,
    !busy && mode !== 'camera' && mode !== 'proof',
  )
  const jobs = sortJobs(list.value || [], fix.point)
  const r = jobs.find((j) => j.id === focus)
  useEffect(() => {
    if (!list.value) return
    const match = list.value.find((row) => row.status === 'verified' && waiting.current.has(row.id))
    if (match) celebrate(match.id)
    waiting.current = new Set(
      list.value.filter((row) => row.status === 'resolved').map((row) => row.id),
    )
  }, [list.value])
  function change(group: number, n: number) {
    select(group)
    turn(n)
    if (group === 2) celebrate(undefined)
  }
  const reviewNote = r && ('review' in r ? r.review.note : r.review_note)
  function queue() {
    if (r) {
      const group = sectionOf(r)
      const index = jobs.filter((row) => sectionOf(row) === group).indexOf(r)
      change(group, Math.floor(index / size))
    }
    open('')
    show(undefined)
    view('queue')
    warn('')
    setDraft(undefined)
  }
  function department(code: string) {
    localStorage.setItem(filterKey, code)
    filterBy(code)
    list.setValue(undefined)
    queue()
    change(section, 0)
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
      <Icon id="down" />
    </button>
  )
  const options = modal === 'menu' && (
    <Sheet close={() => open('')}>
      <h2>Kaputt · Worker</h2>
      <p>{demoMode ? 'Demo jobs on this device' : 'Jobs you take are linked to this browser.'}</p>
      <select aria-label="Department" value={filter} onChange={(e) => department(e.target.value)}>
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
  if (mode !== 'queue' && focus && list.value && !r)
    return (
      <Deck moves={{ up: ['Queue', queue] }}>
        <div className="middle">
          <h2>Job no longer in your queue</h2>
          <button className="pill" onClick={queue}>
            Work queue
          </button>
        </div>
      </Deck>
    )
  if (mode === 'queue' || !r)
    return (
      <>
        <WorkQueue
          jobs={jobs}
          menu={menu}
          section={section}
          page={page}
          size={size}
          change={change}
          open={job}
          location={fix}
          loading={!list.value}
          failed={!!list.error}
          retry={() => retry((n) => n + 1)}
          error={error}
          clearError={error ? () => warn('') : undefined}
          department={filter}
          clear={() => department('')}
          match={jobs.find((j) => j.id === matched && j.status === 'verified')}
          dismiss={() => celebrate(undefined)}
        />
        {options}
      </>
    )
  const available =
      r.status === 'routed' &&
      r.severity !== 'urgent' &&
      (demoMode || ('assignment' in r && r.assignment === 'available')),
    working =
      r.status === 'in_progress' && (demoMode || ('assignment' in r && r.assignment === 'mine'))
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
      if ('assignment' in result) history?.remember(result)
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
  const done = r.status === 'verified'
  const fresh = done && matched === r.id
  const near = distance(r, fix.point)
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
        {fresh && r.photo_before_url && (
          <div className="matchBefore">
            <Cover point={r} src={r.photo_before_url} />
          </div>
        )}
        <div className="shade" />
        {done && (
          <div className={'middle match' + (fresh ? ' fresh' : '')} role="status">
            <div className="badge verified">
              <Icon id="check" />
            </div>
            <h2>Done</h2>
            <p>Reporter confirmed your fix</p>
          </div>
        )}
        <header>
          {menu}
          <Tool icon="grid" label="Work queue" action={queue} />
        </header>
        <div className="caption">
          {!done && (
            <span className="tag">{returned(r) && working ? returnLabel(r) : label[r.status]}</span>
          )}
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
          <p>{time(done ? r.updated_at : r.created_at)}</p>
          <button
            className="meta"
            onClick={() => {
              show(r.id)
              open('details')
            }}
          >
            {near && near + ' · '}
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
        {(error || list.error) && (
          <div className="toast alert" role="alert">
            {error || 'Couldn’t refresh this job. Retrying…'}
          </div>
        )}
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
