import { api, ApiError, type ReportDetail } from './client'
import { listJobs, workerId, type WorkerJob } from './worker'

// Completed jobs leave the worker endpoint. Keep only the proof reference on this
// device and check it against the reporter's decision before crediting a repair.
type Receipt = { id: number; proof: number; at: string; department?: string | null }

export function contributions() {
  const key = 'kaputt.worker.proofs.' + workerId()
  const receipts = new Map<number, Receipt>()
  const retried = new Map<number, number>()
  const completed = new Map<number, ReportDetail>()
  try {
    for (const row of JSON.parse(localStorage.getItem(key) || '[]')) {
      if (
        Number.isSafeInteger(row?.id) &&
        Number.isSafeInteger(row?.proof) &&
        typeof row.at === 'string'
      )
        receipts.set(row.id, row)
    }
  } catch {
    // A corrupt cache must not block taking or completing a job.
  }

  function save() {
    try {
      localStorage.setItem(key, JSON.stringify([...receipts.values()]))
    } catch {
      // Continue with the in-memory history if storage is full.
    }
  }

  function remember(job: WorkerJob) {
    const proof = job.proof
    if (job.assignment !== 'mine' || !proof || proof.review === 'returned') return
    const previous = receipts.get(job.id)
    if (previous?.proof === proof.id && previous.at === proof.created_at) return
    receipts.set(job.id, {
      id: job.id,
      proof: proof.id,
      at: proof.created_at,
      department: job.department,
    })
    completed.delete(job.id)
    save()
  }

  async function check(receipt: Receipt) {
    try {
      const report = await api<ReportDetail>('/api/reports/' + receipt.id, {
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      })
      const proof = report.proofs?.at(-1)
      if (receipts.get(receipt.id) !== receipt || report.id !== receipt.id) return
      if (proof?.id === receipt.proof && proof.created_at === receipt.at) {
        if (report.status === 'verified' && proof.review === 'confirmed') {
          completed.set(report.id, report)
          return
        }
        if (proof.review === 'pending') return
      }
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) return
    }
    // A reset, a return, or another worker's replacement proof.
    if (receipts.get(receipt.id) === receipt) {
      receipts.delete(receipt.id)
      save()
    }
  }

  async function load(department: string) {
    const jobs = await listJobs(department)
    jobs.forEach(remember)
    const active = new Set(jobs.map((job) => job.id))
    const missing = [...receipts.values()].filter(
      (row) =>
        (!department || department === row.department) &&
        !active.has(row.id) &&
        !completed.has(row.id),
    )
    // Rehydrate gradually without a burst of requests on a long history.
    const batch = missing
      .reverse()
      .sort((a, b) => (retried.get(a.id) || 0) - (retried.get(b.id) || 0))
      .slice(0, 6)
    for (const row of batch) retried.set(row.id, Date.now())
    await Promise.all(batch.map(check))
    const history = [...completed.values()].filter(
      (row) => !active.has(row.id) && (!department || row.department === department),
    )
    return [...jobs, ...history]
  }

  return { load, remember }
}
