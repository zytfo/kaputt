import { useEffect, useRef, useState } from 'react'

export type Point = { lat: number; lng: number }

// Only a pin explicitly confirmed in this local test tab may replace GPS.
// Do not persist coordinates in localStorage or send them during preview.
const pinKey = 'kaputt.localPin'
export const localPinEnabled = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
export function tabPin(): Point | undefined {
  if (!localPinEnabled) return
  try {
    const p = JSON.parse(sessionStorage.getItem(pinKey) || 'null')
    if (
      Number.isFinite(p?.lat) &&
      Math.abs(p.lat) <= 90 &&
      Number.isFinite(p?.lng) &&
      Math.abs(p.lng) <= 180
    )
      return { lat: p.lat, lng: p.lng }
  } catch {
    /* Storage can be disabled in embedded browsers. */
  }
}

export function rememberPin(pin?: Point) {
  if (!localPinEnabled) return
  try {
    if (pin) sessionStorage.setItem(pinKey, JSON.stringify(pin))
    else sessionStorage.removeItem(pinKey)
  } catch {
    /* The current draft still works without storage. */
  }
}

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
  function locate(onFound?: () => void) {
    const id = ++request.current
    setFinding(true)
    setProblem('')
    function fail(message: string) {
      if (request.current !== id) return
      setFinding(false)
      setProblem(message)
    }
    const blocked = 'Location blocked. Allow access in browser and device settings.'
    if (!window.isSecureContext) return fail('Open Kaputt over HTTPS to use your location.')
    if (!navigator.geolocation) return fail('Location is unavailable in this browser.')
    const geo = navigator.geolocation
    function requestFix(precise: boolean) {
      try {
        geo.getCurrentPosition(
          ({ coords }) => {
            if (request.current !== id) return
            setPoint({ lat: coords.latitude, lng: coords.longitude })
            setAccuracy(coords.accuracy)
            onFound?.()
            // Keep an approximate fix available during refinement. A pin tap cancels both.
            if (!precise && coords.accuracy > 100) return requestFix(true)
            setFinding(false)
          },
          ({ code }) => {
            if (request.current !== id) return
            if (precise) {
              setFinding(false)
              return
            }
            if (code === 1) return fail(blocked)
            fail(code === 3 ? 'Location timed out.' : 'Location unavailable.')
          },
          {
            enableHighAccuracy: precise,
            maximumAge: precise ? 0 : 30000,
            // A cold start in a webview can exceed several short attempts.
            timeout: precise ? 12000 : 30000,
          },
        )
      } catch {
        fail(blocked)
      }
    }
    requestFix(false)
  }
  function start() {
    const pin = tabPin()
    if (pin) pick(pin)
    else locate()
  }
  return { point, accuracy, finding, problem, pick, locate, stopFinding, start }
}
