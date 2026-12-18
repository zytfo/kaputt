import type { Schemas } from './client'

export type Preview = Schemas['Preview']

// Device demo reviews use UUIDs. The live API uses numeric proof IDs.
export type Review = {
  citizen_id: string
  proof_id: string
  decision: 'confirm' | 'reopen'
  note?: string
}

export type FieldReport = Schemas['ReportDetail'] & {
  proof_id?: string | null
  sample?: number | null
  review_note?: string | null
}
export const demoMode = new URLSearchParams(location.search).get('demo') === '1'
export const sampleTeams = {
  waste: 'MA48',
  road: 'MA28',
  lighting: 'MA33',
  park: 'MA42',
  other: 'OPERATOR',
} as const

export const fieldPath = (path: string) => (demoMode ? path + '?demo=1' : path)
