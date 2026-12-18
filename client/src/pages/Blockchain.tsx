import { useState } from 'react'
import { Icon } from '../../field/UI'
import { time } from '../../field/helpers'
import type { Schemas } from '../api/client'
import { explorer, useRegistry } from '../api/registry'

export function ChainBadge({ chain }: { chain?: Schemas['ChainRef'] | null }) {
  const href = explorer(chain?.explorer_url)
  if (!href) return null
  return (
    <a
      className="chainBadge"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title="Verified on-chain"
      aria-label="Verified on-chain"
      draggable={false}
    >
      <Icon id="shield" />
      <span>Verified on-chain</span>
    </a>
  )
}

const changes = {
  new: 'Submitted',
  routed: 'Sent to department',
  in_progress: 'Work in progress',
  resolved: 'Ready for review',
  verified: 'Fix confirmed',
  rejected: 'Declined',
}

function Transaction({ tx, live }: { tx: Schemas['ChainTx']; live: boolean }) {
  const href = live && explorer(tx.explorer_url)
  const title = tx.kind === 'file' ? 'Report filed' : changes[tx.status]
  const row = (
    <>
      {title}
      <time dateTime={tx.anchored_at}>{time(tx.anchored_at)}</time>
    </>
  )
  return (
    <li>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title="View transaction on Snowtrace"
        >
          {row}
          <Icon id="external" />
        </a>
      ) : (
        <div>{row}</div>
      )}
    </li>
  )
}

function Trail({ id }: { id: number }) {
  const { data, failed, retry } = useRegistry<Schemas['ChainTrail']>(
    '/api/reports/' + id + '/chain',
    id,
  )
  if (failed)
    return (
      <div role="status">
        Couldn’t check the record. <button onClick={retry}>Try again</button>
      </div>
    )
  if (!data) return <p role="status">Checking the record…</p>
  const live = data.network === 'fuji'
  return (
    <div className="chainTrail">
      <small>{live ? 'Avalanche Fuji · Testnet' : 'Test ledger · Offline'}</small>
      {data.matches === false ? (
        <p role="alert">This report has changed since it was filed.</p>
      ) : (
        data.matches === true && (
          <p role="status">This record has not been changed since it was filed.</p>
        )
      )}
      {(data.matches === null || data.pending > 0) && <p role="status">Being recorded…</p>}
      <ol>
        {data.filed && <Transaction tx={data.filed} live={live} />}
        {data.statuses.map((tx) => (
          <Transaction key={tx.tx_hash} tx={tx} live={live} />
        ))}
      </ol>
      <small>
        The blockchain shows a digital fingerprint, an approximate area (~1 km), category,
        department and status history. Your photo, text, name and exact location stay off-chain.
      </small>
    </div>
  )
}

export function Blockchain({ id }: { id: number }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="chainCheck">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon id="shield" />
        Check on the blockchain
        <Icon id="right" />
      </button>
      {open && <Trail id={id} />}
    </div>
  )
}
