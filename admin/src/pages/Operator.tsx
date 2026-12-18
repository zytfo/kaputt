import { useEffect, useState } from 'react'
import {
  api,
  subscribeEvents,
  type Clock,
  type MapPoint,
  type ProviderSlot,
  type Providers,
  type ReportEvent,
  type Stats,
} from '../api/client'
import { ChainRepairTimes } from '../components/ChainRecord'
import ReportMap from '../components/ReportMap'
import { departmentLabel, formatWhen } from '../labels'

const PROVIDER_FIELDS = [
  ['llm_vision', 'Vision model'],
  ['llm_text', 'Text model'],
  ['voice', 'Voice'],
  ['chain', 'Chain'],
] as const

export default function Operator() {
  const [clock, setClock] = useState<Clock | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [points, setPoints] = useState<MapPoint[] | null>(null)
  const [providers, setProviders] = useState<Providers | null>(null)
  const [events, setEvents] = useState<ReportEvent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [advancing, setAdvancing] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      api<Clock>('/api/admin/clock'),
      api<Stats>('/api/admin/stats'),
      api<MapPoint[]>('/api/map/reports'),
      api<Providers>('/api/admin/providers'),
    ])
      .then(([nextClock, nextStats, nextPoints, nextProviders]) => {
        if (cancelled) return
        setClock(nextClock)
        setStats(nextStats)
        setPoints(nextPoints)
        setProviders(nextProviders)
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let unsub = () => {}
    let dead = false
    let refreshTimer: number | undefined
    api<ReportEvent[]>('/api/admin/events?limit=50')
      .then((initial) => {
        if (dead) return
        setEvents(initial)
        unsub = subscribeEvents({}, (event) => {
          setEvents((prev) => {
            const list = prev ?? []
            if (list.some((item) => item.id === event.id)) return list
            return [event, ...list].slice(0, 200)
          })
          window.clearTimeout(refreshTimer)
          refreshTimer = window.setTimeout(() => {
            Promise.all([api<MapPoint[]>('/api/map/reports'), api<Stats>('/api/admin/stats')])
              .then(([nextPoints, nextStats]) => {
                if (dead) return
                setPoints(nextPoints)
                setStats(nextStats)
              })
              .catch(() => {})
          }, 300)
        })
        if (dead) unsub()
      })
      .catch((err: Error) => {
        if (!dead) setEvents([])
        if (!dead) setError((current) => current ?? err.message)
      })
    return () => {
      dead = true
      window.clearTimeout(refreshTimer)
      unsub()
    }
  }, [])

  async function advance() {
    setAdvancing(true)
    setNotice(null)
    try {
      const result = await api<{ clock: Clock; events: ReportEvent[] }>('/api/admin/clock/advance', {
        method: 'POST',
        body: JSON.stringify({ days: 7 }),
      })
      setClock(result.clock)
      setEvents((prev) => {
        const seen = new Set((prev ?? []).map((item) => item.id))
        const fresh = result.events.filter((item) => !seen.has(item.id))
        return [...fresh, ...(prev ?? [])].slice(0, 200)
      })
      setNotice(
        result.events.length
          ? `Advanced 7 days. The agent wrote ${result.events.length} follow-up events.`
          : 'Advanced 7 days. No follow-ups were due.',
      )
      const [nextStats, nextPoints] = await Promise.all([
        api<Stats>('/api/admin/stats'),
        api<MapPoint[]>('/api/map/reports'),
      ])
      setStats(nextStats)
      setPoints(nextPoints)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setAdvancing(false)
    }
  }

  async function resetDemo() {
    if (!window.confirm('Wipe every report, reset the clock, and load the seed data?')) return
    setResetting(true)
    setNotice(null)
    try {
      await api('/api/admin/reset', { method: 'POST' })
      const [nextClock, nextStats, nextPoints, nextProviders, nextEvents] = await Promise.all([
        api<Clock>('/api/admin/clock'),
        api<Stats>('/api/admin/stats'),
        api<MapPoint[]>('/api/map/reports'),
        api<Providers>('/api/admin/providers'),
        api<ReportEvent[]>('/api/admin/events?limit=50'),
      ])
      setClock(nextClock)
      setStats(nextStats)
      setPoints(nextPoints)
      setProviders(nextProviders)
      setEvents(nextEvents)
      setNotice('Demo reset. Seed reports are loaded and the clock is back to now.')
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setResetting(false)
    }
  }

  async function switchProvider(field: (typeof PROVIDER_FIELDS)[number][0], value: string) {
    setNotice(null)
    try {
      const next = await api<Providers>('/api/admin/providers', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: value }),
      })
      setProviders(next)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Operator</h1>
          <p className="lede">City-wide map, the live agent feed, and the demo clock. Time on this screen is virtual.</p>
        </div>
        <div className="clock-box">
          <div>
            <div className="muted">Virtual date</div>
            <strong>{clock ? formatWhen(clock.now) : '…'}</strong>
            <div className="muted">{clock ? `Offset ${clock.offset_days} days` : ''}</div>
          </div>
          <button type="button" onClick={advance} disabled={advancing || resetting || !clock}>
            {advancing ? 'Advancing…' : '+7 days'}
          </button>
          <button type="button" className="danger" onClick={resetDemo} disabled={resetting || advancing}>
            {resetting ? 'Resetting…' : 'Reset demo'}
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {notice && <p className="note">{notice}</p>}

      <section className="stats">
        <Stat label="Reports" value={stats?.totals.reports} />
        <Stat label="Open" value={stats?.totals.open} />
        <Stat label="Verified" value={stats?.totals.verified} />
        <Stat label="Dupes merged" value={stats?.totals.duplicates_merged} />
        <Stat label="Calls" value={stats?.totals.calls_made} />
        <Stat label="Reminders" value={stats?.totals.reminders_sent} />
      </section>

      {stats && (
        <table className="dept-table">
          <thead>
            <tr>
              <th>Department</th>
              <th>Open</th>
              <th>Resolved</th>
              <th>Avg days to resolve</th>
            </tr>
          </thead>
          <tbody>
            {stats.departments.map((row) => (
              <tr key={row.department}>
                <td>{departmentLabel(row.department)}</td>
                <td>{row.open}</td>
                <td>{row.resolved}</td>
                <td>{row.avg_days_to_resolve == null ? '—' : row.avg_days_to_resolve.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <ChainRepairTimes />

      <section className="providers">
        <h2>Providers</h2>
        <div className="provider-grid">
          {providers &&
            PROVIDER_FIELDS.map(([field, label]) => (
              <ProviderSelect
                key={field}
                label={label}
                slot={providers[field]}
                onChange={(value) => switchProvider(field, value)}
              />
            ))}
          {!providers && <p className="muted">Loading providers…</p>}
        </div>
      </section>

      <div className="split operator-split">
        <section className="panel">
          <h2>Map</h2>
          {points && points.length === 0 && <p className="muted">No reports on the map yet.</p>}
          {!points && !error && <p className="muted">Loading map…</p>}
          {points && <ReportMap points={points} />}
          <ul className="legend">
            <li><i className="swatch status-routed" /> Routed</li>
            <li><i className="swatch status-in_progress" /> In progress</li>
            <li><i className="swatch status-resolved" /> Resolved</li>
            <li><i className="swatch status-verified" /> Verified</li>
            <li><i className="swatch status-rejected" /> Rejected</li>
            <li>Orange heat is where reports pile up. Zoom in to split a cluster.</li>
          </ul>
        </section>
        <section className="panel feed">
          <h2>Live agent feed</h2>
          {!events && <p className="muted">Loading events…</p>}
          {events && events.length === 0 && <p className="muted">No events yet.</p>}
          <ol className="timeline">
            {events?.map((event) => (
              <li key={event.id}>
                <span className="muted">
                  #{event.report_id} · {formatWhen(event.created_at)} · {event.actor}
                </span>
                <span>{event.message}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </main>
  )
}

function Stat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="stat">
      <div className="stat-value">{value ?? '—'}</div>
      <div className="muted">{label}</div>
    </div>
  )
}

function ProviderSelect({
  label,
  slot,
  onChange,
}: {
  label: string
  slot: ProviderSlot
  onChange: (value: string) => void
}) {
  const choices = slot.available.includes(slot.active) ? slot.available : [slot.active, ...slot.available]
  return (
    <label className="field">
      {label}
      <select value={slot.active} onChange={(event) => onChange(event.target.value)}>
        {choices.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      {slot.model && <span className="muted">{slot.model}</span>}
    </label>
  )
}
