import { useEffect, useState, useEffectEvent } from 'react'

export const teams: Record<string, string> = {
  MA48: 'Waste Services',
  MA33: 'Street Lighting',
  MA28: 'Road Maintenance',
  MA42: 'City Gardens',
  OPERATOR: 'Manual review',
}
export const team = (id?: string | null) => teams[id || 'OPERATOR']
export const states = {
  new: ['Submitted', 'send'],
  routed: ['Submitted', 'send'],
  in_progress: ['Processing', 'clock'],
  resolved: ['Review', 'compare'],
  verified: ['Done', 'check'],
  rejected: ['Declined', 'x'],
} as const
export type Job = {
  id: number
  title?: string | null
  category?: string | null
  address?: string | null
  department?: string | null
  photo_before_url?: string | null
  created_at: string
  status: keyof typeof states
  proof_id?: string | null
  review_note?: string | null
}
export const nameOf = (r: Job) => r.title || r.category || 'Report #' + r.id
export const place = (r: Job) => r.address?.split(',')[0] || 'Location on map'
export function time(iso: string) {
  const d = new Date(iso)
  return (
    (d.toDateString() === new Date().toDateString()
      ? 'Today'
      : d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })) +
    ' · ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  )
}
export function useRefresh<T>(load: () => Promise<T>, key: string, enabled = true) {
  const fetchLatest = useEffectEvent(load)
  const [value, setValue] = useState<T>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!enabled) return
    let alive = true,
      running = false
    async function refresh() {
      if (running || document.hidden) return
      running = true
      try {
        const data = await fetchLatest()
        if (alive) {
          setValue(data)
          setError('')
        }
      } catch (e) {
        if (alive) setError(String(e))
      } finally {
        running = false
      }
    }
    refresh()
    const t = setInterval(refresh, 2500)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      alive = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [key, enabled])
  return { value, setValue, error }
}
export function usePhoto(file?: Blob) {
  const [photo, set] = useState<{ file: Blob; url: string }>()
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    let active = true
    queueMicrotask(() => {
      if (active) set({ file, url })
    })
    return () => {
      active = false
      URL.revokeObjectURL(url)
    }
  }, [file])
  return photo && photo.file === file ? photo.url : ''
}
export function usePageSize() {
  const [large, set] = useState(innerWidth >= 760)
  useEffect(() => {
    const resize = () => set(innerWidth >= 760)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  return large ? 8 : 6
}
