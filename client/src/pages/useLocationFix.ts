import { useEffect, useRef, useState } from 'react'

export type Point = { lat: number; lng: number }
export function useLocationFix() {
  const [point, setPoint] = useState<Point>()
  const [accuracy, setAccuracy] = useState(0)
  const [finding, setFinding] = useState(false)
  const [problem, setProblem] = useState('')
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
    },
    [],
  )

  function stopFinding() {
    request.current++
    setFinding(false)
  }

  function pick(point?: Point) {
    stopFinding()
    setPoint(point)
    setAccuracy(0)
    setProblem('')
  }

  // Run synchronously on file selection, shutter or explicit retry. A late
  // position must never override a manually confirmed pin or a newer draft.
  function locate() {
    const id = ++request.current
    setFinding(true)
    setProblem('')
    function fail(message: string) {
      if (request.current !== id) return
      setFinding(false)
      setProblem(message)
    }
    const blocked =
      'Location blocked. Allow location for this site and your browser in phone settings, then try again.'
    if (!window.isSecureContext) return fail('Open Kaputt over HTTPS to use your location.')
    if (!navigator.geolocation) return fail('Location is unavailable in this browser.')
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (request.current !== id) return
          setPoint({ lat: coords.latitude, lng: coords.longitude })
          setAccuracy(coords.accuracy)
          setFinding(false)
        },
        ({ code }) =>
          fail(
            code === 1
              ? blocked
              : code === 3
                ? 'Location timed out. Try again.'
                : 'Could not get your location. Check location services.',
          ),
        { enableHighAccuracy: true, maximumAge: 30000, timeout: 12000 },
      )
    } catch {
      fail(blocked)
    }
  }
  return { point, accuracy, finding, problem, pick, locate, stopFinding }
}
