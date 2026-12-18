import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ReportSummary } from '../api/client'
import { getCitizenId } from '../citizen'

// Screen 2 (SPEC §10): cards with status and timeline.
export default function MyReports() {
  const [reports, setReports] = useState<ReportSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<ReportSummary[]>(`/api/reports?citizen_id=${getCitizenId()}`)
      .then(setReports)
      .catch((e: Error) => setError(e.message))
  }, [])

  if (error) return <p>Error: {error}</p>
  if (!reports) return <p>Loading…</p>
  return (
    <main>
      <h1>My reports</h1>
      <ul>
        {reports.map((r) => (
          <li key={r.id}>
            #{r.id} {r.title ?? r.category} · {r.status} · <Link to={`/reports/${r.id}/confirm`}>confirm fix</Link>
          </li>
        ))}
      </ul>
    </main>
  )
}
