import { useEffect, useState } from 'react'
import { api, subscribeEvents, type Schemas, type ReportDetail } from './client'

export type Point = Schemas['MapPoint']
// The worker browser needs neither subscriber data nor transcripts and letters.
type Details = Pick<
  ReportDetail,
  | 'id'
  | 'created_at'
  | 'address'
  | 'department'
  | 'photo_before_url'
  | 'photo_after_url'
  | 'description_ai'
  | 'severity'
>

export function usePublicReports() {
  const [points, setPoints] = useState<Point[]>()
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let queued = false,
      running = false
    async function load() {
      if (document.hidden || controller.signal.aborted) return
      if (running) {
        queued = true
        return
      }
      running = true
      try {
        const rows = await api<Point[]>('/api/map/reports', { signal: controller.signal })
        if (!controller.signal.aborted) {
          setPoints(rows.sort((a, b) => b.id - a.id))
          setError('')
        }
      } catch {
        if (!controller.signal.aborted) setError('Could not refresh reports')
      } finally {
        running = false
        if (queued) {
          queued = false
          void load()
        }
      }
    }
    let timer = 0
    const stop = subscribeEvents({}, () => {
      clearTimeout(timer)
      timer = window.setTimeout(load, 300)
    })
    void load()
    const poll = window.setInterval(load, 30000)
    document.addEventListener('visibilitychange', load)
    return () => {
      controller.abort()
      stop()
      clearTimeout(timer)
      clearInterval(poll)
      document.removeEventListener('visibilitychange', load)
    }
  }, [revision])
  return { points, error, retry: () => refresh((n) => n + 1) }
}

// Only request the details needed on screen. Updating one status invalidates its photo.
export function usePublicPhotos(visible: Point[]) {
  const [photos, setPhotos] = useState<Record<string, Details | null>>({})
  const keys = visible.map(keyFor).join(',')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    for (const key of keys.split(',').filter(Boolean)) {
      const id = key.split(':')[0]
      api<ReportDetail>('/api/reports/' + id, { signal: controller.signal })
        .then((r) => {
          if (controller.signal.aborted) return
          const {
            id,
            created_at,
            address,
            department,
            photo_before_url,
            photo_after_url,
            description_ai,
            severity,
          } = r
          setPhotos((prev) => ({
            ...prev,
            [key]: {
              id,
              created_at,
              address,
              department,
              photo_before_url,
              photo_after_url,
              description_ai,
              severity,
            },
          }))
        })
        .catch(() => {
          if (!controller.signal.aborted) setPhotos((prev) => ({ ...prev, [key]: null }))
        })
    }
    return () => controller.abort()
  }, [keys, attempt])
  return { details: (point: Point) => photos[keyFor(point)], retry: () => setAttempt((n) => n + 1) }
}
const keyFor = (p: Point) => [p.id, p.status, p.reporter_count].join(':')
