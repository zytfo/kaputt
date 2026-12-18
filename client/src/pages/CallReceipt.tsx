import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from '../../field/UI'
import { api, type Schemas } from '../api/client'

type Receipt = Schemas['VoiceReceipt']
type Attempt = Receipt['attempts'][number]

function Outcome({ attempt, ended }: { attempt: Attempt; ended: boolean }) {
  const go = useNavigate()
  const { outcome, report_id, message, emergency, title } = attempt
  if (outcome === 'filing') return <strong>Filing report…</strong>
  if (outcome === 'unknown') return <strong>Filing unconfirmed. Check My reports.</strong>
  if (outcome === 'not_an_issue' || report_id == null)
    return (
      <div>
        <strong>No report filed</strong>
        <p>{message}</p>
      </div>
    )
  const heading = outcome === 'created' ? 'Report filed' : 'Existing report'
  return (
    <div>
      {emergency && (
        <p role="alert">
          {emergency.message} <a href="tel:112">Call 112</a>
        </p>
      )}
      <strong>
        <Icon id="check" /> {heading} #{report_id}
      </strong>
      {title && <p>{title}</p>}
      <p>{message}</p>
      {ended && (
        <button
          className="pill"
          onClick={() =>
            go('/reports/' + report_id, {
              replace: true,
              state: { message, emergency },
            })
          }
        >
          View report #{report_id}
        </button>
      )}
    </div>
  )
}

// Poll independently of the media stream. Either side can hang up while
// classification, a duplicate lookup or the database commit is still running.
export function CallReceipt({ path, ended }: { path: string; ended: boolean }) {
  const [receipt, setReceipt] = useState<Receipt>()
  const [unavailable, setUnavailable] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: number | undefined
    const deadline = ended
      ? window.setTimeout(() => {
          controller.abort()
          setUnavailable(true)
        }, 20000)
      : undefined

    async function check() {
      const current = await api<Receipt>(path, { signal, cache: 'no-store' }).catch(() => undefined)
      if (signal.aborted) return
      if (current) {
        setReceipt(current)
        setUnavailable(false)
        if (current.ended && current.attempts.every((a) => a.outcome !== 'filing')) {
          clearTimeout(deadline)
          return
        }
      } else setUnavailable(true)
      timer = window.setTimeout(check, ended ? 1000 : 1800)
    }
    void check()
    return () => {
      controller.abort()
      clearTimeout(timer)
      clearTimeout(deadline)
    }
  }, [path, ended, retry])

  const attempts = receipt?.attempts || []
  return (
    <div className="callReceipt" role="status">
      {attempts.map((attempt, i) =>
        unavailable && attempt.outcome === 'filing' ? null : (
          <Outcome key={i} attempt={attempt} ended={ended} />
        ),
      )}
      {unavailable ? (
        <div>
          <strong>Couldn’t verify the latest result</strong>
          {ended && (
            <button
              className="pill"
              onClick={() => {
                setUnavailable(false)
                setRetry((n) => n + 1)
              }}
            >
              Check again
            </button>
          )}
        </div>
      ) : (
        !attempts.length && (
          <strong>
            {receipt?.ended
              ? 'No report filed'
              : ended || !receipt
                ? 'Checking filing status…'
                : 'No report filed yet'}
          </strong>
        )
      )}
    </div>
  )
}
