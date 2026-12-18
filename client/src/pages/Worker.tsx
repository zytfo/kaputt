import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Deck, Icon, Pair, Sheet, Tool } from '../../field/UI'
import { states, team, time, usePageSize } from '../../field/helpers'
import { usePublicReports, usePublicPhotos, type Point } from '../api/publicReports'

const icons = {
  waste: 'M5 7h14m-11 0 1 14h6l1-14M10 4h4m-2 7v6',
  lighting: 'M4 20h8M8 20V7a4 4 0 0 1 8 0m-4 4 2-4h4l2 4zM16 14v4m-3-4-2 2m8-2 2 2',
  road: 'M4 21 9 3m6 0 5 18M12 5v2m0 4v3m0 4v3',
  park: 'M12 2 6 10h3l-5 7h16l-5-7h3zM12 17v5',
  other: 'M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12M12 7v4m0 3v.1',
}
const labels = {
  new: 'New',
  routed: 'Open',
  in_progress: 'In progress',
  resolved: 'Awaiting verification',
  verified: 'Done',
  rejected: 'Declined',
}
function Cover({ point, src }: { point: Point; src?: string | null }) {
  const [broken, setBroken] = useState<string>()
  if (src && broken !== src)
    return <img className="photo" src={src} alt="" draggable={false} onError={() => setBroken(src)} />
  const category = point.category || 'other'
  return (
    <div className={'photo symbol ' + category}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d={icons[category]} />
      </svg>
    </div>
  )
}
export default function Worker() {
  const { points, error, retry } = usePublicReports()
  const [query, setQuery] = useSearchParams()
  const [panel, setPanel] = useState<'menu' | 'details'>()
  const [compare, setCompare] = useState(false)
  const size = usePageSize()
  const status = query.get('status') || ''
  const filter = Object.hasOwn(labels, status) ? status : ''
  const rows = points?.filter((p) => !filter || filter === p.status) || []
  const index = rows.findIndex((p) => p.id === Number(query.get('job')))
  const current = rows[index]
  const total = Math.ceil(rows.length / size)
  const page = Math.max(0, Math.min(Number(query.get('page')) | 0, total - 1))
  const slice = (n: number) => rows.slice(n * size, (n + 1) * size)
  const photos = usePublicPhotos(current ? rows.slice(Math.max(0, index - 1), index + 2) : slice(page))
  const detail = current && photos.details(current)
  function open(p: Point) {
    setCompare(false)
    setQuery({ status: filter, job: String(p.id) }, { replace: !!current })
  }
  function album(n: number) {
    setCompare(false)
    setQuery({ status: filter, page: String(n) }, { replace: true })
  }
  const back = () => album(Math.floor(index / size))
  const menu = (
    <button className="pill" onClick={() => setPanel('menu')}>
      Worker · Live
      <Icon id="compare" />
    </button>
  )
  const sheet = panel === 'menu' && (
    <Sheet close={() => setPanel(undefined)}>
      <h2>Live reports</h2>
      <p>Browse only. Claiming jobs and sending proof are available in the device demo.</p>
      <select
        aria-label="Status"
        value={filter}
        onChange={(e) => {
          setQuery({ status: e.target.value }, { replace: true })
          setPanel(undefined)
        }}
      >
        <option value="">All statuses</option>
        {Object.entries(labels).map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
      <a className="primary" href="/worker?demo=1">
        Try worker demo
      </a>
      <a href="/">Reporter</a>
    </Sheet>
  )
  const warning = error && (
    <button aria-live="polite" className="toast alert" onClick={retry}>
      {points ? 'Showing saved results. ' : ''}
      {error} · Retry
    </button>
  )
  function cover(p: Point) {
    const d = photos.details(p)
    return (
      <Cover point={p} src={(p.status === 'verified' && d?.photo_after_url) || d?.photo_before_url} />
    )
  }
  function grid(n: number) {
    return (
      <div className="album liveAlbum">
        <div className="tiles">
          {slice(n).map((p) => {
            const d = photos.details(p)
            return (
              <button className="tile" key={p.id} onClick={() => open(p)}>
                {cover(p)}
                <div className="tileTop">
                  <span>{d ? time(d.created_at) : '#' + p.id}</span>
                  <i className={p.status} aria-label={labels[p.status]} title={labels[p.status]}>
                    <Icon id={states[p.status][1]} />
                  </i>
                </div>
                <div className="tileText">
                  <b>{p.title || 'Report #' + p.id}</b>
                  <small>{d?.address?.split(',')[0] || labels[p.status]}</small>
                </div>
              </button>
            )
          })}
        </div>
      </div>
    )
  }
  if (!current) {
    const next = () => album(page + 1),
      prev = () => album(page - 1)
    return (
      <>
        <Deck
          key={page + filter}
          moves={{
            left: page < total - 1 ? ['Next', next, grid(page + 1)] : undefined,
            right: page > 0 ? ['Previous', prev, grid(page - 1)] : undefined,
          }}
        >
          {grid(page)}
          <header className="liveHead">
            <h2>{labels[filter as Point['status']] || 'Reports'}</h2>
            {menu}
          </header>
          {!rows.length && (
            <div className="middle">
              <Icon id="grid" />
              <h2>{error ? 'Offline' : points ? 'No reports yet' : 'Loading…'}</h2>
              {filter && <button onClick={() => setQuery({})}>Show all reports</button>}
            </div>
          )}
          {total > 0 && (
            <footer>
              <button disabled={!page} aria-label="Previous page" onClick={prev}>
                <Icon id="left" />
              </button>
              <small>
                Read only · {page + 1} / {total}
              </small>
              <button disabled={page === total - 1} aria-label="Next page" onClick={next}>
                <Icon id="right" />
              </button>
            </footer>
          )}
          {warning}
        </Deck>
        {sheet}
      </>
    )
  }
  const prev = rows[index - 1],
    next = rows[index + 1]
  if (compare && detail?.photo_after_url && detail.photo_before_url)
    return (
      <Deck moves={{ up: ['Reports', back] }}>
        <Pair job={{ ...current, ...detail }} after={detail.photo_after_url} />
        <header>
          <Tool icon="back" label="Back to report" action={() => setCompare(false)} />
        </header>
        {warning}
      </Deck>
    )
  const title = current.title || 'Report #' + current.id
  return (
    <>
      <Deck
        key={current.id}
        moves={{
          up: ['Reports', back],
          left: next ? ['Next', () => open(next), cover(next)] : undefined,
          right: prev ? ['Previous', () => open(prev), cover(prev)] : undefined,
        }}
      >
        {cover(current)}
        <div className="shade" />
        <header>
          {menu}
          <Tool icon="grid" label="All reports" action={back} />
        </header>
        <div className="caption">
          <span className="tag">
            {labels[current.status]}
            {detail?.severity === 'urgent' ? ' · Urgent' : ''}
          </span>
          <h1>
            <button onClick={() => setPanel('details')}>{title}</button>
          </h1>
          {detail ? (
            <>
              <p>{time(detail.created_at)}</p>
              <button className="meta" onClick={() => setPanel('details')}>
                {[detail.address?.split(',')[0], team(detail.department)].filter(Boolean).join(' · ')}
              </button>
            </>
          ) : detail === null ? (
            <button className="pill" onClick={photos.retry}>
              Retry details
            </button>
          ) : (
            <p>Loading…</p>
          )}
        </div>
        <footer>
          <button disabled={!prev} aria-label="Previous report" onClick={() => open(prev)}>
            <Icon id="left" />
          </button>
          {detail?.photo_after_url && detail.photo_before_url ? (
            <button className="pill" onClick={() => setCompare(true)}>
              Compare
              <Icon id="compare" />
            </button>
          ) : (
            <button className="pill" onClick={() => setPanel('details')}>
              Details
            </button>
          )}
          <button disabled={!next} aria-label="Next report" onClick={() => open(next)}>
            <Icon id="right" />
          </button>
        </footer>
        {warning}
      </Deck>
      {sheet}
      {panel === 'details' && (
        <Sheet close={() => setPanel(undefined)}>
          <h2>{title}</h2>
          <p>
            {labels[current.status]} · #{current.id}
          </p>
          {detail?.description_ai && <p>{detail.description_ai}</p>}
          <p>{detail?.address || current.lat.toFixed(5) + ', ' + current.lng.toFixed(5)}</p>
          <a
            className="primary"
            href={'https://maps.apple.com/?daddr=' + current.lat + ',' + current.lng}
            target="_blank"
            rel="noreferrer"
          >
            Directions
            <Icon id="pin" />
          </a>
        </Sheet>
      )}
    </>
  )
}
