import { demoReport, reviewDemo } from '../api/demo'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, ApiError, type ReportDetail, type VerifyResult } from '../api/client'
import { getCitizenId } from '../citizen'
import { Actions, Deck, Pair, Sheet, Tool } from '../../field/UI'
import { Camera } from '../../field/Camera'
import { demoMode, fieldPath, type FieldReport, type Review } from '../api/field'
import { reviewProof } from '../api/worker'
import { useRefresh, usePhoto } from '../../field/helpers'
export default function ConfirmFix() {
  const { id } = useParams(),
    go = useNavigate(),
    path = '/api/reports/' + id
  const [busy, wait] = useState(''),
    [failure, warn] = useState(''),
    [note, set] = useState<string>()
  const { value: r, error } = useRefresh<FieldReport>(
    () => (demoMode ? demoReport(Number(id)) : api<ReportDetail>(path)),
    path,
    !busy && note === undefined,
  )
  const [capture, stage] = useState<Blob>()
  const captured = usePhoto(capture)
  const back = () => go(fieldPath('/reports/' + id), { replace: true })
  const citizen_id = getCitizenId()
  const latest = r?.proofs?.at(-1)
  const pending = r?.status === 'resolved' && (demoMode ? !!r.proof_id : latest?.review === 'pending')
  const after = pending && !demoMode ? latest?.photo_url : r?.photo_after_url
  async function save(file?: Blob, decision?: Review['decision']) {
    if (busy) return
    wait(file ? 'Comparing photos' : 'Saving decision')
    warn('')
    try {
      let message = ''
      if (!demoMode && file && !pending && !r?.assignee) {
        const body = new FormData()
        body.set('photo', file, 'after.jpg')
        body.set('citizen_id', citizen_id)
        const result = await api<VerifyResult>(path + '/verify', { method: 'POST', body })
        message = result.reason
      } else if (pending && decision) {
        if (demoMode && r?.proof_id)
          await reviewDemo(Number(id), { citizen_id, proof_id: r.proof_id, decision, note })
        else if (!demoMode && latest) await reviewProof(Number(id), latest.id, decision, note)
        else return
        message = decision === 'confirm' ? 'Fix confirmed' : 'Returned to crew'
      } else return
      go(fieldPath('/reports/' + id), { replace: true, state: { message } })
    } catch (e) {
      if (!demoMode && e instanceof ApiError && e.code === 'stale_review') {
        go(fieldPath('/reports/' + id), {
          replace: true,
          state: { message: 'That photo was already reviewed or replaced.' },
        })
      } else warn(String(e))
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
  if (r.status === 'resolved' && r.assignee === 'worker' && !pending)
    return (
      <div className="loading">
        No worker photo ready<button onClick={back}>Back to report</button>
      </div>
    )
  if (capture && r.status === 'resolved' && !pending) {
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
  if (r.status === 'resolved' && !pending && !demoMode)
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
  if (!after)
    return (
      <div className="loading">
        Photo unavailable<button onClick={back}>Back to report</button>
      </div>
    )
  const confirm = () => save(undefined, 'confirm')
  const reopen = () => set('')
  return (
    <>
      <Deck
        key={latest?.id || r.proof_id || id}
        busy={busy}
        moves={{
          up: ['Report', back],
          left: pending ? ['Still broken', reopen] : undefined,
          right: pending ? ['Confirm', confirm] : undefined,
        }}
      >
        <Pair readOnly={!pending} job={r} after={after} />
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
            maxLength={500}
            value={note}
            onChange={(e) => set(e.target.value)}
            placeholder="What did the crew miss? (optional)"
          />
          <button
            className="primary"
            onClick={() => {
              set(undefined)
              void save(undefined, 'reopen')
            }}
          >
            Return to crew
          </button>
        </Sheet>
      )}
    </>
  )
}
