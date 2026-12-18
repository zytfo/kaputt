import { Link } from 'react-router-dom'
import { Icon } from '../../field/UI'
import { teams, time } from '../../field/helpers'
import type { Schemas } from '../api/client'
import { explorer, useRegistry } from '../api/registry'

type Stats = Schemas['ChainStats']

function days(n: number | null) {
  return n === null ? '—' : n + (n === 1 ? ' day' : ' days')
}

function Rankings({ data }: { data: Stats }) {
  const rows = [...data.departments].sort(
    (a, b) => (b.avg_days_to_fix ?? -1) - (a.avg_days_to_fix ?? -1),
  )
  const longest = rows[0]?.avg_days_to_fix || 1
  const contract = data.network === 'fuji' && explorer(data.contract_url)
  return (
    <>
      {rows.length ? (
        <>
          <div className="rankHead">
            <span>Department</span>
            <span>Average time to fix</span>
          </div>
          <ol className="rankings">
            {rows.map((row) => {
              const avg = row.avg_days_to_fix
              return (
                <li key={row.department}>
                  <div className="rankTitle">
                    <h2>
                      {teams[row.department] ?? row.name}
                      {row.department.startsWith('MA') && (
                        <small>{row.department.replace('MA', 'MA ')}</small>
                      )}
                    </h2>
                    {avg === null ? <small>No fixes yet</small> : <strong>{days(avg)}</strong>}
                  </div>
                  <div className="timeBar" aria-hidden="true">
                    <div style={{ width: ((avg ?? 0) / longest) * 100 + '%' }} />
                  </div>
                  <dl>
                    <div>
                      <dt>Median</dt>
                      <dd>{days(row.median_days_to_fix)}</dd>
                    </div>
                    <div>
                      <dt>Fixed</dt>
                      <dd>{row.fixed}</dd>
                    </div>
                    <div>
                      <dt>Open</dt>
                      <dd>{row.open}</dd>
                    </div>
                    <div>
                      <dt>Oldest open</dt>
                      <dd>{days(row.oldest_open_days)}</dd>
                    </div>
                  </dl>
                </li>
              )
            })}
          </ol>
        </>
      ) : (
        <p role="status">No repairs or reports recorded yet.</p>
      )}
      <div className="citySource">
        {data.network === 'fuji' ? (
          <>
            <p>Computed only from the public blockchain record.</p>
            {contract && (
              <a href={contract} target="_blank" rel="noopener noreferrer">
                View contract on Snowtrace <Icon id="external" />
              </a>
            )}
          </>
        ) : (
          <p>These figures come from an offline test ledger.</p>
        )}
        <p>
          Time runs from filing to the first resolution or confirmed fix. Reopened reports count as
          open again. Departments are simulated.
        </p>
      </div>
    </>
  )
}

export default function City() {
  const { data, failed, retry } = useRegistry<Stats>('/api/chain/departments')
  return (
    <main className="repairTimes">
      <title>Vienna repair times · Kaputt</title>
      <div className="cityHero">
        <div className="cityNav">
          <Link to="/">
            <Icon id="back" /> Kaputt
          </Link>
          {data && <small>{time(data.as_of)}</small>}
        </div>
        <h1>
          How fast does
          <br />
          Vienna fix things?
        </h1>
        {data && (
          <p>
            {data.network === 'fuji' ? 'Avalanche Fuji · Testnet' : 'Offline test ledger'} ·{' '}
            {data.events} events
          </p>
        )}
      </div>
      <div className="cityBody">
        {failed ? (
          <div role="status">
            <p>Repair times are unavailable right now.</p>
            <button onClick={retry}>
              <Icon id="retry" /> Try again
            </button>
          </div>
        ) : data ? (
          <Rankings data={data} />
        ) : (
          <p role="status">Reading the registry…</p>
        )}
      </div>
    </main>
  )
}
