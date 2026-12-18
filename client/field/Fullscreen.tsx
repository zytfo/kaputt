import { useEffect, useState } from 'react'

export function Fullscreen({ close }: { close: () => void }) {
  const [active, setActive] = useState(!!document.fullscreenElement)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const changed = () => setActive(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])

  if (!active && matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches)
    return null

  if (!active && (failed || !document.fullscreenEnabled || !document.documentElement.requestFullscreen))
    return (
      <details>
        <summary>Hide address bar</summary>
        <p>On iPhone, use Safari’s Share menu, choose Add to Home Screen and enable Open as Web App.</p>
        <p>On Android, install Kaputt from Chrome’s menu. Open it from the Home Screen.</p>
      </details>
    )

  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      close()
    } catch {
      setFailed(true)
    }
  }
  return <button onClick={toggle}>{active ? 'Exit fullscreen' : 'Enter fullscreen'}</button>
}
