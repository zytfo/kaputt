import { useEffect, useState } from 'react'
import { api, type ReportSummary } from '../api/client'

// Department tab (SPEC §10): queue per department, report detail, In progress / Resolved / Reject.
export default function Department() {
  const [reports, setReports] = useState<ReportSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<ReportSummary[]>('/api/admin/reports')
      .then(setReports)
      .catch((e: Error) => setError(e.message))
  }, [])

  if (error) return <p>Error: {error}</p>
  if (!reports) return <p>Loading…</p>
  return (
    <main>
      <h1>Department queue</h1>
      <ul>
        {reports.map((r) => (
          <li key={r.id}>
            #{r.id} {r.department} · {r.title ?? r.category} · {r.status} · priority {r.priority}
          </li>
        ))}
      </ul>
    </main>
  )
}
