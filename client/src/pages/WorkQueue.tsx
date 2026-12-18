import { type ReactNode } from 'react'
import { Cover, Deck, Icon, Tool } from '../../field/UI'
import { nameOf, place, time } from '../../field/helpers'
import { sectionOf, returned, returnLabel, distance, type Task } from './workOrder'
import type { useLocationFix } from './useLocationFix'

const sections = ['Open', 'My jobs', 'Done']
const empty = ['No open jobs', 'No jobs in progress', 'No confirmed fixes yet']
const hints = [
  'New jobs will appear here.',
  'Take an open job to start.',
  'Fixes confirmed by reporters appear here on this device.',
]

type Props = {
  jobs: Task[]
  menu: ReactNode
  section: number
  page: number
  size: number
  change: (section: number, page: number) => void
  open: (id: number) => void
  location: ReturnType<typeof useLocationFix>
  loading: boolean
  failed: boolean
  retry: () => void
  error: string
  department?: string
  clear: () => void
  match?: Task
  dismiss: () => void
  clearError?: () => void
}

export default function WorkQueue({
  jobs,
  menu,
  section,
  page,
  size,
  change,
  open,
  location,
  loading,
  failed,
  retry,
  error,
  department,
  clear,
  match,
  dismiss,
  clearError,
}: Props) {
  const groups = sections.map((_, n) => jobs.filter((job) => sectionOf(job) === n))
  const rows = groups[section]
  const count = Math.ceil(rows.length / size)
  const current = Math.max(0, Math.min(page, count - 1))
  const next = () => change(section, current + 1)
  const prev = () => change(section, current - 1)
  const sorted = !!location.point
  const grid = (n: number) => (
    <div className="album jobAlbum">
      <div className="tiles">
        {rows.slice(n * size, n * size + size).map((job) => {
          const done = job.status === 'verified'
          const near = distance(job, location.point)
          const status = returned(job)
            ? returnLabel(job)
            : job.status === 'resolved'
              ? 'In review'
              : 'Working'
          return (
            <button key={job.id} className="tile" onClick={() => open(job.id)}>
              <Cover
                point={job}
                src={
                  ((done || job.status === 'resolved') && job.photo_after_url) ||
                  job.photo_before_url
                }
              />
              <div className="tileTop">
                <span>{time(done ? job.updated_at : job.created_at)}</span>
                {done && (
                  <i className="verified">
                    <Icon id="check" />
                  </i>
                )}
              </div>
              <div className="tileText">
                {section === 1 && (
                  <span className="workState">
                    <Icon
                      id={returned(job) ? 'retry' : job.status === 'resolved' ? 'clock' : 'camera'}
                    />
                    {status}
                  </span>
                )}
                <b>{nameOf(job)}</b>
                <small>
                  {near && near + ' · '}
                  {place(job)}
                </small>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
  const problem =
    error ||
    (failed && rows.length
      ? 'Showing previous jobs. Reconnecting…'
      : section === 0 && location.problem)
  const closeProblem = error || failed ? clearError : () => location.pick()
  const footer = (!loading && section === 0) || department || count > 1
  return (
    <Deck
      key={section + '-' + current}
      mode={footer ? 'workQueue' : 'workQueue noFooter'}
      moves={{
        left: current + 1 < count ? ['Next', next, grid(current + 1)] : undefined,
        right: current > 0 ? ['Previous', prev, grid(current - 1)] : undefined,
      }}
    >
      {grid(current)}
      <header className="workHead">
        <h2>Work queue</h2>
        {menu}
        <nav aria-label="Job status">
          {sections.map((title, i) => (
            <button key={title} aria-pressed={section === i} onClick={() => change(i, 0)}>
              {title}
              {!loading && <small>{groups[i].length}</small>}
            </button>
          ))}
        </nav>
      </header>
      {!rows.length && failed ? (
        <div className="middle" role="status">
          <Icon id="retry" />
          <h2>Can’t load jobs</h2>
          <p>We’ll keep trying automatically.</p>
          <button className="primary" onClick={retry}>
            Retry now
          </button>
        </div>
      ) : (
        !rows.length && (
          <div className="middle">
            <Icon id={section === 2 ? 'check' : section === 1 ? 'clock' : 'grid'} />
            <h2>{loading ? 'Connecting…' : empty[section]}</h2>
            {!loading && <p>{department ? 'Filtered by ' + department : hints[section]}</p>}
            {!loading && section !== 0 && (
              <button className="pill" onClick={() => change(0, 0)}>
                Find jobs
              </button>
            )}
          </div>
        )
      )}
      {footer && (
        <footer>
          {!loading && section === 0 ? (
            <button
              aria-pressed={sorted}
              onClick={() => {
                if (sorted || location.finding) location.pick()
                else location.locate()
                change(section, 0)
              }}
            >
              <Icon id="locate" />
              {sorted ? 'Nearest first' : location.finding ? 'Locating…' : 'Near me'}
            </button>
          ) : (
            <span />
          )}
          {department && (
            <button
              className="department"
              onClick={clear}
              aria-label={'Clear filter ' + department}
            >
              {department}
              <Icon id="x" />
            </button>
          )}
          {count > 1 && (
            <div className="pager">
              <button aria-label="Previous page" disabled={!current} onClick={prev}>
                <Icon id="left" />
              </button>
              <small>
                {current + 1} / {count}
              </small>
              <button aria-label="Next page" disabled={current + 1 === count} onClick={next}>
                <Icon id="right" />
              </button>
            </div>
          )}
        </footer>
      )}
      {problem ? (
        <div role="alert" className="toast alert receipt">
          <span>{problem}</span>
          {closeProblem && <Tool icon="x" label="Dismiss message" action={closeProblem} />}
        </div>
      ) : (
        match && (
          <div className="toast receipt matchNotice" role="status">
            <button onClick={() => open(match.id)}>
              <Icon id="check" />
              <span>
                Reporter confirmed your fix<small>{nameOf(match)}</small>
              </span>
            </button>
            <Tool icon="x" label="Dismiss confirmation" action={dismiss} />
          </div>
        )
      )}
    </Deck>
  )
}
