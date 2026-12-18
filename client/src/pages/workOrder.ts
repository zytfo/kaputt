import type { WorkerJob } from '../api/worker'
import type { FieldReport } from '../api/field'
import type { Point } from './useLocationFix'

export type Task = FieldReport | WorkerJob

export function sectionOf(job: Task) {
  return job.status === 'routed' ? 0 : job.status === 'verified' ? 2 : 1
}

export function returned(job: Task) {
  return 'review' in job ? job.review.state === 'returned' : !!job.review_note
}

export function returnLabel(job: Task) {
  return 'proof' in job && job.proof?.ai_check?.fixed === false ? 'Retake photo' : 'Returned'
}

function rank(job: Task) {
  if (job.status === 'in_progress') return returned(job) ? 0 : 1
  if (job.status === 'resolved') return 2
  return job.status === 'routed' ? 3 : 4
}

// Great-circle distance. The worker's location never leaves this page.
function metres(a: Point, b: Point) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)))
}

export function distance(job: Task, point?: Point) {
  if (!point || job.status !== 'routed') return ''
  const m = metres(job, point)
  if (m < 50) return '<50 m'
  return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1) + ' km'
}

export function sortJobs(rows: Task[], point?: Point) {
  return [...rows].sort((a, b) => {
    const order = rank(a) - rank(b)
    if (order) return order
    if (a.status === 'verified') return Date.parse(b.updated_at) - Date.parse(a.updated_at)
    if (point && a.status === 'routed') return metres(a, point) - metres(b, point)
    return 0
  })
}
