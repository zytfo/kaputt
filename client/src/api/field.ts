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
