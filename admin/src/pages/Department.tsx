import { useEffect, useRef, useState } from 'react'
import {
  api,
  subscribeEvents,
  type Department,
  type DepartmentCode,
  type OpenCall,
  type Proof,
  type ReportDetail,
  type ReportSummary,
  type Status,
} from '../api/client'
import { ChainRecord } from '../components/ChainRecord'
import IncomingCall from '../components/IncomingCall'
import { DEPARTMENT_CODES, departmentLabel, formatWhen, statusLabel } from '../labels'

const QUEUE_CODES: DepartmentCode[] = ['MA48', 'MA28', 'MA33', 'MA42', 'OPERATOR']

export default function Department() {
  const [departments, setDepartments] = useState<Department[]>([])
  const [code, setCode] = useState<DepartmentCode>('MA48')
  const [phone, setPhone] = useState('')
  const [phoneNote, setPhoneNote] = useState<string | null>(null)
  const [reports, setReports] = useState<ReportSummary[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ReportDetail | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)

  const current = departments.find((item) => item.code === code)
  const selectedIdRef = useRef<number | null>(null)
  selectedIdRef.current = selectedId

  useEffect(() => {
    setPhone(current?.phone ?? '')
    setPhoneNote(null)
  }, [current?.code, current?.phone])

  useEffect(() => {
    let dead = false
    let timer: number | undefined
    let openReportChanged = false

    async function loadQueue(initial: boolean) {
      if (initial) {
        setReports(null)
        setListError(null)
      }
      try {
        const [rows, nextDepartments] = await Promise.all([
          api<ReportSummary[]>(`/api/admin/reports?department=${code}`),
          api<Department[]>('/api/admin/departments'),
        ])
        if (dead) return
        setReports(rows)
        setDepartments(nextDepartments)
        setSelectedId((prev) => (prev && rows.some((row) => row.id === prev) ? prev : (rows[0]?.id ?? null)))
      } catch (error) {
        if (!dead && initial) setListError(error instanceof Error ? error.message : String(error))
      }
    }

    function loadOpenReport(reportId: number) {
      api<ReportDetail>(`/api/reports/${reportId}`)
        .then((row) => {
          if (!dead && selectedIdRef.current === reportId) setDetail(row)
        })
        .catch((error: Error) => {
          if (!dead && selectedIdRef.current === reportId) setDetailError(error.message)
        })
    }

    void loadQueue(true)
    const unsubscribe = subscribeEvents({}, (event) => {
      if (event.report_id === selectedIdRef.current) openReportChanged = true
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const refreshOpen = openReportChanged
        openReportChanged = false
        void loadQueue(false)
        const openId = selectedIdRef.current
        if (refreshOpen && openId != null) loadOpenReport(openId)
      }, 300)
    })

    return () => {
      dead = true
      window.clearTimeout(timer)
      unsubscribe()
    }
  }, [code])

  useEffect(() => {
    if (selectedId == null) {
      setDetail(null)
      return
    }
    let cancelled = false
    setDetailError(null)
    api<ReportDetail>(`/api/reports/${selectedId}`)
      .then((row) => {
        if (!cancelled) setDetail(row)
      })
      .catch((error: Error) => {
        if (!cancelled) setDetailError(error.message)
      })
    return () => {
      cancelled = true
    }
  }, [selectedId])

  function openCallReport(call: OpenCall) {
    if (QUEUE_CODES.includes(call.department)) setCode(call.department)
    setSelectedId(call.report_id)
  }

  async function savePhone(event: React.FormEvent) {
    event.preventDefault()
    setPhoneNote(null)
    try {
      const updated = await api<Department>(`/api/admin/departments/${code}`, {
        method: 'PATCH',
        body: JSON.stringify({ phone: phone.trim() || null }),
      })
      setDepartments((prev) => prev.map((item) => (item.code === updated.code ? updated : item)))
      setPhoneNote('Saved. The agent calls this number on follow-up.')
    } catch (error) {
      setPhoneNote(error instanceof Error ? error.message : String(error))
    }
  }

  function applyDetail(next: ReportDetail) {
    setDetail(next)
    setReports((prev) => prev?.map((row) => (row.id === next.id ? { ...row, ...next } : row)) ?? prev)
  }

  function showMerged(kept: ReportDetail) {
    if (kept.department && QUEUE_CODES.includes(kept.department)) setCode(kept.department)
    setSelectedId(kept.id)
    applyDetail(kept)
  }

  const options = departments.length
    ? departments.filter((item) => QUEUE_CODES.includes(item.code))
    : DEPARTMENT_CODES.map((item) => ({ code: item, name: departmentLabel(item), open_count: 0 }))

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Department queue</h1>
          <p className="lede">Pick a department, open a report, and mark it in progress, resolved, or rejected.</p>
        </div>
        <label className="field">
          Department
          <select value={code} onChange={(event) => setCode(event.target.value as DepartmentCode)}>
            {options.map((item) => (
              <option key={item.code} value={item.code}>
                {departmentLabel(item.code)} ({item.open_count} open)
              </option>
            ))}
          </select>
        </label>
      </div>

      <IncomingCall onOpenReport={openCallReport} />

      <form className="phone-row" onSubmit={savePhone}>
        <label className="field grow">
          Phone the agent calls
          <input
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="+43…"
            inputMode="tel"
          />
        </label>
        <button type="submit">Save number</button>
        {phoneNote && <p className="note">{phoneNote}</p>}
      </form>

      <div className="split">
        <section className="panel queue">
          {listError && <p className="error">{listError}</p>}
          {!listError && !reports && <p className="muted">Loading queue…</p>}
          {reports && reports.length === 0 && <p className="muted">No reports in this queue.</p>}
          <ul className="cards">
            {reports?.map((report) => (
              <li key={report.id}>
                <button
                  type="button"
                  className={report.id === selectedId ? 'card selected' : 'card'}
                  onClick={() => setSelectedId(report.id)}
                >
                  <span className="card-title">
                    #{report.id} {report.title ?? report.category ?? 'Untitled'}
                  </span>
                  <span className={`status status-${report.status}`}>{statusLabel(report.status)}</span>
                  <span className="muted">
                    {report.address ?? 'No address'} · priority {report.priority} · {report.reporter_count}{' '}
                    {report.reporter_count === 1 ? 'reporter' : 'reporters'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel detail">
          {!selectedId && <p className="muted">Select a report.</p>}
          {detailError && <p className="error">{detailError}</p>}
          {selectedId && !detail && !detailError && <p className="muted">Loading report…</p>}
          {detail && (
            <ReportDetailView
              detail={detail}
              onUpdated={applyDetail}
              onOpenReport={(id) => setSelectedId(id)}
              onMerged={showMerged}
            />
          )}
        </section>
      </div>
    </main>
  )
}

const WORKER_EVENTS = new Set(['claimed', 'proof_submitted', 'review_returned'])
const CLOSED = new Set<Status>(['resolved', 'verified', 'rejected'])
const REVIEW_LABEL = { pending: 'Waiting for the reporter', returned: 'Sent back to the worker', confirmed: 'Reporter confirmed the fix' }

function ReportDetailView({
  detail,
  onUpdated,
  onOpenReport,
  onMerged,
}: {
  detail: ReportDetail
  onUpdated: (next: ReportDetail) => void
  onOpenReport: (id: number) => void
  onMerged: (kept: ReportDetail) => void
}) {
  const [reason, setReason] = useState('')
  const [mergeInto, setMergeInto] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [mergeError, setMergeError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Status | 'route' | 'merge' | null>(null)
  const [routeTo, setRouteTo] = useState<DepartmentCode>('MA48')
  const canStart = detail.status === 'routed'
  const canClose = detail.status === 'routed' || detail.status === 'in_progress'
  const canMerge = !CLOSED.has(detail.status) && detail.merged_into == null
  const needsRoute = detail.department == null || detail.department === 'OPERATOR' || detail.category === 'other'
  const proofs = detail.proofs ?? []
  const workerEvents = detail.events.filter((event) => WORKER_EVENTS.has(event.type))

  useEffect(() => {
    setReason(detail.rejection_reason ?? '')
    setMergeInto('')
    setMergeError(null)
    setActionError(null)
  }, [detail.id, detail.rejection_reason])

  async function setStatus(status: 'in_progress' | 'resolved' | 'rejected') {
    setActionError(null)
    if (status === 'rejected' && !reason.trim()) {
      setActionError('A reason is required to reject.')
      return
    }
    setBusy(status)
    try {
      const next = await api<ReportDetail>(`/api/admin/reports/${detail.id}/status`, {
        method: 'POST',
        body: JSON.stringify({
          status,
          ...(status === 'rejected' ? { reason: reason.trim() } : {}),
        }),
      })
      onUpdated(next)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  async function mergeReport() {
    const into = Number(mergeInto)
    if (!Number.isInteger(into) || into < 1) {
      setActionError('Enter the id of the report to keep.')
      return
    }
    setBusy('merge')
    setMergeError(null)
    try {
      const kept = await api<ReportDetail>(`/api/admin/reports/${detail.id}/merge`, {
        method: 'POST',
        body: JSON.stringify({ into_report_id: into }),
      })
      onMerged(kept)
    } catch (error) {
      setMergeError(mergeFailure(error))
    } finally {
      setBusy(null)
    }
  }

  async function routeReport() {
    setBusy('route')
    setActionError(null)
    try {
      const next = await api<ReportDetail>(`/api/admin/reports/${detail.id}/route`, {
        method: 'POST',
        body: JSON.stringify({ department: routeTo }),
      })
      onUpdated(next)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <article>
      <header className="detail-head">
        <div>
          <h2>
            #{detail.id} {detail.title ?? 'Report'}
          </h2>
          <p className="muted">
            {departmentLabel(detail.department)} · {detail.address ?? 'No address'} · filed {formatWhen(detail.created_at)}
          </p>
        </div>
        <span className={`status status-${detail.status}`}>{statusLabel(detail.status)}</span>
      </header>

      {detail.severity === 'urgent' && <p className="banner">Marked urgent. The citizen was shown the emergency number.</p>}
      {detail.merged_into != null && (
        <p className="banner">
          Merged into #{detail.merged_into}.{' '}
          <button type="button" className="ghost" onClick={() => onOpenReport(detail.merged_into!)}>
            Open it
          </button>
        </p>
      )}
      {detail.assignee === 'worker' && <p className="banner">A worker took this job.</p>}

      <div className="photos">
        <figure>
          {detail.photo_before_url ? (
            <img src={detail.photo_before_url} alt="Photo submitted with the report" />
          ) : (
            <div className="photo-empty">No before photo</div>
          )}
          <figcaption>Before</figcaption>
        </figure>
        <figure>
          {detail.photo_after_url ? (
            <img src={detail.photo_after_url} alt="Photo sent to confirm the fix" />
          ) : (
            <div className="photo-empty">No after photo</div>
          )}
          <figcaption>After</figcaption>
        </figure>
      </div>

      <h3>AI description</h3>
      <p>{detail.description_ai ?? 'The agent has not written a description yet.'}</p>

      <h3>Letter to the department</h3>
      <pre className="letter">{detail.letter_de ?? 'No German letter yet.'}</pre>

      {detail.chain && (
        <p>
          <a href={detail.chain.explorer_url} target="_blank" rel="noreferrer">
            Verified on-chain
          </a>
        </p>
      )}
      <ChainRecord reportId={detail.id} />

      {proofs.length > 0 && (
        <>
          <h3>Worker proofs</h3>
          <div className="proofs">
            {proofs.map((proof) => (
              <ProofCard key={proof.id} proof={proof} />
            ))}
          </div>
        </>
      )}
      {workerEvents.length > 0 && (
        <>
          <h3>Worker progress</h3>
          <ol className="timeline">
            {workerEvents.map((event) => (
              <li key={event.id}>
                <span className="muted">{formatWhen(event.created_at)}</span>
                <span>{event.message}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      {canMerge && (
        <div className="actions">
          <label className="field">
            Merge into report
            <input
              value={mergeInto}
              onChange={(event) => setMergeInto(event.target.value)}
              inputMode="numeric"
              placeholder="Report id to keep"
            />
          </label>
          <button type="button" disabled={busy != null} onClick={mergeReport}>
            {busy === 'merge' ? 'Merging…' : 'Merge'}
          </button>
          <p className="note">Both reports must still be open. A resolved report cannot be the one you keep.</p>
          {mergeError && <p className="error">{mergeError}</p>}
        </div>
      )}
      {!canMerge && detail.merged_into == null && (
        <p className="note">This report is closed, so it cannot be merged.</p>
      )}

      {needsRoute && (
        <div className="actions">
          <label className="field">
            Route manually
            <select value={routeTo} onChange={(event) => setRouteTo(event.target.value as DepartmentCode)}>
              {DEPARTMENT_CODES.filter((item) => item !== 'OPERATOR').map((item) => (
                <option key={item} value={item}>
                  {departmentLabel(item)}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={busy != null} onClick={routeReport}>
            {busy === 'route' ? 'Routing…' : 'Route'}
          </button>
        </div>
      )}

      <div className="actions">
        <button type="button" disabled={!canStart || busy != null} onClick={() => setStatus('in_progress')}>
          {busy === 'in_progress' ? 'Saving…' : 'In progress'}
        </button>
        <button type="button" disabled={!canClose || busy != null} onClick={() => setStatus('resolved')}>
          {busy === 'resolved' ? 'Saving…' : 'Resolved'}
        </button>
      </div>
      <label className="field">
        Reject reason
        <textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          placeholder="Private property, not our area."
        />
      </label>
      <button type="button" className="danger" disabled={!canClose || busy != null} onClick={() => setStatus('rejected')}>
        {busy === 'rejected' ? 'Rejecting…' : 'Reject'}
      </button>
      {detail.rejection_reason && <p className="note">Rejected: {detail.rejection_reason}</p>}
      {actionError && <p className="error">{actionError}</p>}

      <h3>Timeline</h3>
      <ol className="timeline">
        {detail.events.map((event) => (
          <li key={event.id}>
            <span className="muted">{formatWhen(event.created_at)}</span>
            <span>{event.message}</span>
          </li>
        ))}
        {detail.events.length === 0 && <li className="muted">No events yet.</li>}
      </ol>

      {detail.calls.length > 0 && (
        <>
          <h3>Calls</h3>
          <ul className="calls">
            {detail.calls.map((call) => (
              <li key={call.id}>
                <strong>{call.direction}</strong> {call.outcome ?? call.summary ?? 'No outcome yet'}
                {call.promised_date ? ` · promised ${call.promised_date}` : ''}
              </li>
            ))}
          </ul>
        </>
      )}
    </article>
  )
}

function mergeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const text = message.toLowerCase()
  if (text.includes('only open')) {
    return 'That report is resolved, verified, or rejected. Choose a report that is still open.'
  }
  if (text.includes('worker holds')) {
    return 'A worker holds this report. Merge the other report into this one.'
  }
  if (text.includes('itself')) return 'A report cannot be merged into itself.'
  if (text.includes('not found')) return 'No report has that id.'
  return message
}

function ProofCard({ proof }: { proof: Proof }) {
  return (
    <figure>
      <img src={proof.photo_url} alt="Photo a worker sent as proof" />
      <figcaption>
        {formatWhen(proof.created_at)}
        <br />
        {proof.ai_check
          ? `AI: ${proof.ai_check.fixed ? 'looks fixed' : 'not fixed'}. ${proof.ai_check.reason}`
          : 'No AI check yet.'}
        <br />
        {REVIEW_LABEL[proof.review]}
        {proof.review_note ? ` — ${proof.review_note}` : ''}
      </figcaption>
    </figure>
  )
}
