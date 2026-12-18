import { useEffect, useState } from 'react'
import { api, subscribeEvents, type ChainStats, type ChainTrail, type Status } from '../api/client'
import { formatWhen, statusLabel } from '../labels'

function days(value: number | null) {
  if (value == null) return '—'
  const rounded = Math.round(value * 10) / 10
  return `${rounded} ${rounded === 1 ? 'day' : 'days'}`
}

export function ChainRecord({ reportId }: { reportId: number }) {
  const [trail, setTrail] = useState<ChainTrail | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let dead = false
    async function load() {
      try {
        const next = await api<ChainTrail>(`/api/reports/${reportId}/chain`)
        if (!dead) {
          setTrail(next)
          setError(null)
        }
      } catch (caught) {
        if (!dead) setError(caught instanceof Error ? caught.message : String(caught))
      }
    }
    void load()
    const unsubscribe = subscribeEvents({ report_id: reportId }, (event) => {
      if (event.type === 'chain_anchored') void load()
    })
    return () => {
      dead = true
      unsubscribe()
    }
  }, [reportId])

  return (
    <section>
      <h3>On-chain record</h3>
      {error && <p className="error">{error}</p>}
      {!trail && !error && <p className="muted">Checking the record…</p>}
      {trail && (
        <>
          <p className="muted">{trail.network === 'fuji' ? 'Avalanche Fuji testnet' : 'Offline test ledger'}</p>
          {trail.matches === false && <p className="warning">Record changed after anchoring.</p>}
          {trail.matches === true && <p className="note">This record has not been changed since it was filed.</p>}
          {(trail.matches == null || trail.pending > 0) && <p className="note">Being recorded…</p>}
          {trail.content_hash && <p className="muted">Content hash {trail.content_hash}</p>}
          <ol className="timeline">
            {trail.filed && <ChainRow kind="Filed" status={trail.filed.status} when={trail.filed.anchored_at} href={trail.filed.explorer_url} />}
            {trail.statuses.map((tx) => (
              <ChainRow key={tx.tx_hash} kind="Status" status={tx.status} when={tx.anchored_at} href={tx.explorer_url} />
            ))}
            {!trail.filed && trail.statuses.length === 0 && <li className="muted">No transactions yet.</li>}
          </ol>
          {trail.contract_url && (
            <p>
              <a href={trail.contract_url} target="_blank" rel="noreferrer">
                Registry contract
              </a>
            </p>
          )}
        </>
      )}
    </section>
  )
}

function ChainRow({
  kind,
  status,
  when,
  href,
}: {
  kind: string
  status: Status
  when: string
  href: string | null
}) {
  const label = `${kind}: ${statusLabel(status)}`
  return (
    <li>
      <span className="muted">{formatWhen(when)}</span>
      {href ? (
        <a href={href} target="_blank" rel="noreferrer">
          {label}
        </a>
      ) : (
        <span>{label}</span>
      )}
    </li>
  )
}

export function ChainRepairTimes() {
  const [stats, setStats] = useState<ChainStats | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let dead = false
    async function load() {
      try {
        const next = await api<ChainStats>('/api/chain/departments')
        if (!dead) {
          setStats(next)
          setError(null)
        }
      } catch (caught) {
        if (!dead) setError(caught instanceof Error ? caught.message : String(caught))
      }
    }
    void load()
    const unsubscribe = subscribeEvents({}, (event) => {
      if (event.type === 'chain_anchored') void load()
    })
    return () => {
      dead = true
      unsubscribe()
    }
  }, [])

  const rows = stats ? [...stats.departments].sort((a, b) => (b.avg_days_to_fix ?? -1) - (a.avg_days_to_fix ?? -1)) : []

  return (
    <section>
      <h2>Repair times from the blockchain</h2>
      <p className="muted">Computed only from the public blockchain record. Departments are simulated.</p>
      {error && <p className="error">{error}</p>}
      {!stats && !error && <p className="muted">Reading the registry…</p>}
      {stats && (
        <>
          <p className="muted">
            {stats.network === 'fuji' ? 'Avalanche Fuji testnet' : 'Offline test ledger'} · {stats.events} events
            {stats.contract_url ? (
              <>
                {' '}
                ·{' '}
                <a href={stats.contract_url} target="_blank" rel="noreferrer">
                  View contract
                </a>
              </>
            ) : null}
          </p>
          {rows.length === 0 ? (
            <p className="muted">No repairs or reports recorded yet.</p>
          ) : (
            <table className="dept-table">
              <thead>
                <tr>
                  <th>Department</th>
                  <th>Average</th>
                  <th>Median</th>
                  <th>Fixed</th>
                  <th>Open</th>
                  <th>Oldest open</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.department}>
                    <td>{row.name}</td>
                    <td>{days(row.avg_days_to_fix)}</td>
                    <td>{days(row.median_days_to_fix)}</td>
                    <td>{row.fixed}</td>
                    <td>{row.open}</td>
                    <td>{days(row.oldest_open_days)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  )
}
