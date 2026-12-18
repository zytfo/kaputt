import { api, type ReportDetail, type Schemas } from './client'
import type { operations } from './schema'
import { getCitizenId } from '../citizen'

export type WorkerJob = Schemas['WorkerJob']
type ReviewRequest = operations['reviewProof']['requestBody']['content']['application/json']

// Keep this independent of the reporter UUID. A job belongs to this browser profile.
export function workerId() {
  const key = 'kaputt.worker_id'
  let id = localStorage.getItem(key)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(key, id)
  }
  return id
}

function workerHeaders() {
  return { 'X-Worker-Id': workerId() }
}

const root = '/api/worker/reports'
export function listJobs(department: string) {
  const query = department ? '?' + new URLSearchParams({ department }) : ''
  return api<WorkerJob[]>(root + query, {
    headers: workerHeaders(),
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  })
}

export function claimJob(id: number) {
  return api<WorkerJob>(root + '/' + id + '/claim', { method: 'POST', headers: workerHeaders() })
}

export function submitProof(id: number, draft: { blob: Blob; attempt: string }) {
  const body = new FormData()
  body.set('attempt_id', draft.attempt)
  body.set('photo', draft.blob, 'after.jpg')
  return api<WorkerJob>(root + '/' + id + '/proof', { method: 'POST', headers: workerHeaders(), body })
}

export function reviewProof(
  id: number,
  proof_id: number,
  decision: ReviewRequest['decision'],
  note?: string,
) {
  const body: ReviewRequest = { citizen_id: getCitizenId(), proof_id, decision, note }
  return api<ReportDetail>('/api/reports/' + id + '/review', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}
