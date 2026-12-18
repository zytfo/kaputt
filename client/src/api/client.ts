import type { components } from './schema'

export type Schemas = components['schemas']
export type ReportSummary = Schemas['ReportSummary']
export type ReportDetail = Schemas['ReportDetail']
export type ReportEvent = Schemas['ReportEvent']
export type SubmitResult = Schemas['SubmitResult']
export type VerifyResult = Schemas['VerifyResult']

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, detail: string) {
    super(detail)
    this.status = status
    this.code = code
  }
}

/** Fetch wrapper for the Kaputt API. Pass FormData as the body for multipart endpoints. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(path, { ...init, headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText, code: 'http_error' }))
    throw new ApiError(res.status, err.code, err.detail)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

/** Subscribe to live agent events. Returns an unsubscribe function. */
export function subscribeEvents(
  params: { report_id?: number; citizen_id?: string },
  onEvent: (e: ReportEvent) => void,
): () => void {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]),
  )
  const es = new EventSource(`/api/events/stream?${qs}`)
  es.addEventListener('report_event', (m) => onEvent(JSON.parse((m as MessageEvent).data)))
  return () => es.close()
}
