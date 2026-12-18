import type { Schemas } from './client'

// Proposed additions only. Keep the generated contract unchanged until the backend adopts them.
export type Preview = {
  dangerous: boolean
  choices: { title: string; department?: Schemas['DepartmentCode']; selection?: string }[]
}
export type Review = {
  citizen_id: string
  proof_id: string
  decision: 'confirm' | 'reopen'
  note?: string
}
export const previewEnabled = import.meta.env.VITE_FIELD_PREVIEW === 'true'

export type FieldReport = Schemas['ReportDetail'] & {
  proof_id?: string | null
  sample?: number | null
  review_note?: string | null
}
export const workerEnabled = import.meta.env.VITE_WORKER_API === 'true'
export const demoMode =
  new URLSearchParams(location.search).get('demo') === '1' ||
  (location.pathname === '/worker' && !workerEnabled)
export const sampleTeams = {
  waste: 'MA48',
  road: 'MA28',
  lighting: 'MA33',
  park: 'MA42',
  other: 'OPERATOR',
} as const

export const fieldPath = (path: string) => (demoMode ? path + '?demo=1' : path)
