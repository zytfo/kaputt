import { Blockchain, ChainBadge } from './Blockchain'
import { demoMode, fieldPath } from '../api/field'
import { captureNote, photoTime } from '../../field/metadata'
import { listDemo, demoReport } from '../api/demo'
import { useState } from 'react'
import { useParams, useLocation, useNavigate } from 'react-router-dom'
import { api, type ReportSummary, type ReportDetail } from '../api/client'
import { getCitizenId } from '../citizen'
import { Deck, Icon, Photo, Sheet, Tile, Tool } from '../../field/UI'
import { nameOf, place, team, states, time, useRefresh, usePageSize } from '../../field/helpers'
function Card({ r }: { r: ReportSummary }) {
  const [label, icon] = states[r.status]
  return (
    <>
      <Photo src={r.photo_before_url} />
      <div className="shade" />
      <div className="middle">
        <div className={'badge ' + r.status}>
          <Icon id={icon} />
        </div>
      </div>
      <div className="caption">
        <h1>{nameOf(r)}</h1>
        <p>
          {place(r)} · {team(r.department)}
        </p>
        <small>
          {label} · {time(r.created_at)}
        </small>
      </div>
    </>
  )
}
export default function MyReports() {
  const { id } = useParams(),
    go = useNavigate(),
    loc = useLocation()
  const { value: list, error } = useRefresh(
    () =>
      demoMode ? listDemo() : api<ReportSummary[]>('/api/reports?citizen_id=' + getCitizenId()),
    'album',
  )
  const [info, show] = useState(false)
  const size = usePageSize()
  const index = list?.findIndex((r) => r.id === Number(id)) ?? -1
  const { value: detail, error: detailError } = useRefresh(
    () => (demoMode ? demoReport(Number(id)) : api<ReportDetail>('/api/reports/' + id)),
    id || '',
    index >= 0,
  )
  const r = detail?.id === Number(id) ? detail : list?.[index]
  const [page, set] = useState(loc.state?.page || 0)
  // Keep the receipt on the destination report through loading and polling.
  // Clear the history entry on dismissal so Back cannot resurrect it.
  const notice = loc.state
  const receipt = notice?.emergency ? (
    <div className="toast alert" role="alert">
      {notice.emergency.message}{' '}
      <a href={'tel:' + notice.emergency.phone}>{notice.emergency.phone}</a>
      <p>{notice.message}</p>
    </div>
  ) : notice?.message ? (
    <div className="toast receipt">
      <span role="status">{notice.message}</span>
      <Tool
        icon="x"
        label="Dismiss message"
        action={() => go(loc.pathname + loc.search, { replace: true, state: null })}
      />
    </div>
  ) : null
  const camera = () => go(fieldPath('/'))
  const album = () =>
    go(fieldPath('/reports'), { state: { page: Math.max(0, Math.floor(index / size)) } })
  const open = (job: ReportSummary) => go(fieldPath('/reports/' + job.id), { replace: !!id })
  if (!list || list.length === 0 || (id && !r))
    return (
      <Deck moves={{ up: ['Camera', camera] }}>
        {id && receipt}
        <div className="middle">
          <Icon id="grid" />
          <h2>{error || (!list ? 'Loading…' : id ? 'Report unavailable' : 'No reports yet')}</h2>
          <button className="primary" onClick={id ? album : camera}>
            {id ? 'My reports' : 'Take a photo'}
          </button>
        </div>
      </Deck>
    )
  if (!id) {
    const count = Math.ceil(list.length / size),
      p = Math.min(count - 1, page),
      next = () => set(p + 1),
      prev = () => set(p - 1)
    const grid = (n: number) => (
      <div className="album">
        <div className="tiles">
          {list.slice(n * size, n * size + size).map((j) => (
            <div className="albumItem" key={j.id}>
              <Tile job={j} open={() => open(j)} />
              {!demoMode && <ChainBadge chain={j.chain} />}
            </div>
          ))}
        </div>
      </div>
    )
    const waiting = list.filter((j) => j.status === 'resolved')
    return (
      <Deck
        key={p}
        moves={{
          up: ['Camera', camera],
          left: p < count - 1 ? ['Next', next, grid(p + 1)] : undefined,
          right: p > 0 ? ['Previous', prev, grid(p - 1)] : undefined,
        }}
      >
        {grid(p)}
        <footer>
          {waiting.length ? (
            <button onClick={() => go(fieldPath('/reports/' + waiting[0].id + '/confirm'))}>
              Review · {waiting.length}
            </button>
          ) : (
            <span />
          )}
          {count > 1 && (
            <div className="pager center">
              <button disabled={!p} aria-label="Previous page" onClick={prev}>
                <Icon id="left" />
              </button>
              {Array.from({ length: count }, (_, i) => (
                <i key={i} className={p === i ? 'active' : ''} />
              ))}
              <button aria-label="Next page" disabled={p >= count - 1} onClick={next}>
                <Icon id="right" />
              </button>
            </div>
          )}
          <Tool icon="camera" label="Camera" action={camera} />
        </footer>
        {error && <div className="toast">{error}</div>}
      </Deck>
    )
  }
  if (!r) return null
  const next = list[index + 1],
    prev = list[index - 1],
    review = () => go(fieldPath('/reports/' + id + '/confirm'))
  const [label, icon] = states[r.status]
  const taken = detail?.id === r.id && captureNote(detail.description_raw)
  const compare =
    r.status === 'resolved' ||
    (r.status === 'verified' && detail?.id === r.id && detail.photo_after_url)
  return (
    <>
      <Deck
        key={id}
        moves={{
          up: ['Reports', album],
          down: ['Camera', camera],
          left: next ? ['Next', () => open(next), <Card key={next.id} r={next} />] : undefined,
          right: prev ? ['Previous', () => open(prev), <Card key={prev.id} r={prev} />] : undefined,
        }}
      >
        <Photo
          src={
            r.status === 'verified' && detail?.id === r.id && detail.photo_after_url
              ? detail.photo_after_url
              : r.photo_before_url
          }
        />
        <div className="shade" />
        <header>
          {demoMode && (
            <a className="pill" href={'/worker?demo=1&job=' + id}>
              Worker
            </a>
          )}
          <Tool style="center" icon="camera" label="Camera" action={camera} />
          {!demoMode && <ChainBadge chain={r.chain} />}
        </header>
        <div className="middle">
          <button
            className={'badge ' + r.status}
            aria-label={compare ? 'Compare photos' : label}
            onClick={compare ? review : () => show(true)}
          >
            <Icon id={icon} />
          </button>
          {r.status === 'resolved' && (
            <button className="pill" onClick={review}>
              Review fix
            </button>
          )}
        </div>
        <div className="caption">
          <h1>{nameOf(r)}</h1>
          <button className="meta" onClick={() => show(true)}>
            {place(r)} · {team(r.department)}
          </button>
          {taken && <small title={taken}>{photoTime(taken)}</small>}
          <small>
            {taken && 'Filed '}
            {time(r.created_at)}
          </small>
        </div>
        <footer>
          {prev ? <Tool icon="left" label="Previous report" action={() => open(prev)} /> : <span />}
          <Tool style="center" icon="grid" label="My reports" action={album} />
          {next && <Tool icon="right" label="Next report" action={() => open(next)} />}
        </footer>
        {receipt ||
          ((detailError || error) && (
            <div className="toast" role="status">
              {detailError || error}
            </div>
          ))}
      </Deck>
      {info && (
        <Sheet close={() => show(false)}>
          <h2>{label}</h2>
          <p>
            {r.address} · {team(r.department)}
          </p>
          {detail?.rejection_reason && <p>{detail.rejection_reason}</p>}
          {!demoMode && <Blockchain key={r.id} id={r.id} />}
          {detail?.id === r.id &&
            detail.events
              .filter((e) => e.type !== 'chain_anchored')
              .map((e) => (
                <div key={e.id}>
                  <small>{time(e.created_at)}</small>
                  <p>{e.message}</p>
                </div>
              ))}
        </Sheet>
      )}
    </>
  )
}
