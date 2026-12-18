import type { DepartmentCode, Status } from './api/client'

export const DEPARTMENT_CODES: DepartmentCode[] = ['MA48', 'MA28', 'MA33', 'MA42', 'OPERATOR']

const DEPARTMENT_LABELS: Record<DepartmentCode, string> = {
  MA48: 'MA 48 · Waste',
  MA28: 'MA 28 · Roads',
  MA33: 'MA 33 · Lighting',
  MA42: 'MA 42 · Parks',
  OPERATOR: 'Operator queue',
}

const STATUS_LABELS: Record<Status, string> = {
  new: 'New',
  routed: 'Routed',
  in_progress: 'In progress',
  resolved: 'Resolved',
  verified: 'Verified',
  rejected: 'Rejected',
}

export function departmentLabel(code: DepartmentCode | null | undefined): string {
  if (!code) return 'Unassigned'
  return DEPARTMENT_LABELS[code]
}

export function statusLabel(status: Status): string {
  return STATUS_LABELS[status]
}

export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}
