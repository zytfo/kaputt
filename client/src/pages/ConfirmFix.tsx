import { demoReport, reviewDemo } from '../api/demo'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, type ReportDetail, type VerifyResult } from '../api/client'
import { getCitizenId } from '../citizen'
import { Actions, Deck, Pair, Sheet, Tool } from '../../field/UI'
import { Camera } from '../../field/Camera'
import { demoMode, fieldPath, type Review } from '../api/field'
import { useRefresh, usePhoto } from '../../field/helpers'
export default function ConfirmFix() {
  const { id } = useParams(),
    go = useNavigate(),
    path = '/api/reports/' + id
  const [busy, wait] = useState(''),
    [failure, warn] = useState(''),
    [note, set] = useState<string>()
  const { value: r, error } = useRefresh(
    () => (demoMode ? demoReport(Number(id)) : api<ReportDetail & { proof_id?: string | null }>(path)),
    path,
    !busy && note === undefined,
  )
  const [capture, stage] = useState<Blob>()
  const captured = usePhoto(capture)
  const back = () => go(fieldPath('/reports/' + id), { replace: true })
  const citizen_id = getCitizenId()
  async function save(file?: Blob, review?: Review) {
    if (busy) return
    wait(file ? 'Comparing photos' : 'Saving decision')
    warn('')
    try {
      let message = ''
      if (file) {
        const body = new FormData()
        body.set('photo', file, 'after.jpg')
        body.set('citizen_id', citizen_id)
        const result = await api<VerifyResult>(path + '/verify', { method: 'POST', body })
        message = result.reason
      } else {
        if (demoMode && review) await reviewDemo(Number(id), review)
        else await api(path + '/review', { method: 'POST', body: JSON.stringify(review) })
        message = review?.decision === 'confirm' ? 'Fix confirmed' : 'Returned to crew'
      }
      go(fieldPath('/reports/' + id), { replace: true, state: { message } })
    } catch (e) {
      warn(String(e))
    } finally {
      wait('')
    }
  }
  if (!r || !['verified', 'resolved'].includes(r.status))
    return (
      <div className="loading">
        {error || (!r ? 'Loading…' : 'No review pending')}
        <button onClick={back}>Back to report</button>
      </div>
    )
  if (capture && r.status === 'resolved') {
    const retake = () => stage(undefined)
    const verify = () => save(capture)
    return (
      <Deck busy={busy} moves={{ left: ['Retake', retake], right: ['Verify', verify] }}>
        <Pair job={r} after={captured} />
        <header>
          <Tool icon="back" label="Back to report" action={back} />
        </header>
        <Actions left="Retake" right="Verify fix" cancel={retake} accept={verify} />
        {failure && <div className="toast alert">{failure}</div>}
      </Deck>
    )
  }
  if (!r.photo_after_url || (!r.proof_id && r.status === 'resolved'))
    return busy ? (
      <div className="loading">{busy}</div>
    ) : (
      <Camera
        after
        exit={back}
        reference={r.photo_before_url}
        message={failure}
        shot={(file) => stage(file)}
      />
    )
  const pending = r.status === 'resolved'
  const confirm = () => save(undefined, { citizen_id, proof_id: r.proof_id!, decision: 'confirm' })
  const reopen = () => set('')
  return (
    <>
      <Deck
        busy={busy}
        moves={{
          up: ['Report', back],
          left: pending ? ['Still broken', reopen] : undefined,
          right: pending ? ['Confirm', confirm] : undefined,
        }}
      >
        <Pair job={r} after={r.photo_after_url} />
        <header>
          <Tool icon="back" label="Back to report" action={back} />
        </header>
        {pending && <Actions left="Still broken" right="Confirm fix" cancel={reopen} accept={confirm} />}
        {(failure || error) && <div className="toast alert">{failure || error}</div>}
      </Deck>
      {note !== undefined && (
        <Sheet close={() => set(undefined)}>
          <h2>Still broken?</h2>
          <textarea
            autoFocus
            maxLength={300}
            value={note}
            onChange={(e) => set(e.target.value)}
            placeholder="What did the crew miss? (optional)"
          />
          <button
            className="primary"
            onClick={() => {
              set(undefined)
              void save(undefined, { citizen_id, proof_id: r.proof_id!, decision: 'reopen', note })
            }}
          >
            Return to crew
          </button>
        </Sheet>
      )}
    </>
  )
}
