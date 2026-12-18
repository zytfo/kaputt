import { useEffect, useState } from 'react'
import { api, subscribeEvents, type Schemas } from './client'

// The contract exposes explorer links only for the public network.
export function explorer(url?: string | null) {
  return url?.startsWith('https://') ? url : undefined
}

export function useRegistry<T extends Schemas['ChainStats'] | Schemas['ChainTrail']>(
  path: string,
  reportId?: number,
) {
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let request: AbortController
    let timer: number
    async function refresh() {
      clearTimeout(timer)
      request?.abort()
      request = new AbortController()
      const { signal } = request
      try {
        const result = await api<T>(path, { signal })
        if (signal.aborted) return
        setData(result)
        setFailed(false)
        // A stream may be interrupted or miss an anchor during initial connection.
        if ('pending' in result && (result.pending || result.matches === null))
          timer = window.setTimeout(refresh, 15000)
      } catch {
        if (!signal.aborted) setFailed(true)
      }
    }
    const unsubscribe =
      reportId === undefined
        ? undefined
        : subscribeEvents({ report_id: reportId }, (event) => {
            if (event.report_id === reportId && event.type === 'chain_anchored') void refresh()
          })
    void refresh()
    return () => {
      clearTimeout(timer)
      request.abort()
      unsubscribe?.()
    }
  }, [path, reportId, revision])
  return {
    data,
    failed,
    retry: () => {
      setFailed(false)
      setRevision((n) => n + 1)
    },
  }
}
