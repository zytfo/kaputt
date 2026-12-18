import { useRef, useState, useEffect, type ReactNode, type PointerEvent } from 'react'
import { nameOf, place, states, team, time, type Job } from './helpers'
const paths = {
  locate: 'M12 2v3m0 14v3M2 12h3m14 0h3M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  down: 'm6 9 6 6 6-6',
  shield: 'M12 2 4 5v6c0 5 3.5 9 8 11 4.5-2 8-6 8-11V5z M8.5 11.5l2.4 2.4 4.8-5',
  external: 'M5 19 19 5M6 5h13v13',
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4 M9 22h6',
  camera:
    'M3 6h4l2-3h6l2 3h4q1 0 1 1v12q0 1-1 1H3q-1 0-1-1V7q0-1 1-1 M17 13a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  send: 'M22 2 2 10l9 3 3 9z M11 13 22 2',
  check: 'm4 12 5 5L20 6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  compare: 'm8 7-5 5 5 5m8-10 5 5-5 5',
  retry: 'M3 4v7h7 M3 11a9 9 0 1 1 2 7',
  left: 'm15 5-7 7 7 7',
  right: 'm9 5 7 7-7 7',
  back: 'M21 12H3m8-8-8 8 8 8',
  x: 'M5 5l14 14M19 5 5 19',
  image: 'M3 3h18v18H3zM3 17l5-5 4 4 4-6 5 7M10 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  pin: 'M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
}
type Glyph = keyof typeof paths
export function Icon({ id }: { id: Glyph }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={paths[id]} />
    </svg>
  )
}
export function Tool({
  icon,
  label,
  action,
  style = '',
}: {
  icon: Glyph
  label: string
  action: () => void
  style?: string
}) {
  return (
    <button className={'tool ' + style} title={label} aria-label={label} onClick={action}>
      <Icon id={icon} />
    </button>
  )
}
export function Photo({ src }: { src?: string | null }) {
  return src ? (
    <img className="photo" draggable={false} src={src} alt="" />
  ) : (
    <div className="photo blank">
      <Icon id="pin" />
    </div>
  )
}
export function Sheet({ close, children }: { close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <Tool style="close" icon="x" label="Close" action={close} />
        {children}
      </section>
    </dialog>
  )
}

type Dir = 'left' | 'right' | 'up' | 'down'
type Action = [string, () => void, ReactNode?]
type Moves = Partial<Record<Dir, Action>>
export function Deck({
  children,
  moves,
  busy = '',
  mode = '',
}: {
  children: ReactNode
  moves: Moves
  busy?: string
  mode?: string
}) {
  const start = useRef<{ x: number; y: number; id: number; axis?: 'x' | 'y' } | null>(null)
  const [drag, set] = useState<{ dir: Dir; distance: number; end?: boolean }>()
  const done = useRef(false)
  const [committed, commit] = useState(false)
  const clickBlock = useRef(false)
  const timer = useRef<number>(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open]') ||
        busy ||
        done.current ||
        e.target instanceof HTMLInputElement ||
        e.repeat
      )
        return
      const dir = (
        { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as Record<
          string,
          Dir
        >
      )[e.key]
      if (dir && moves[dir]) {
        e.preventDefault()
        moves[dir][1]()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function down(e: PointerEvent) {
    if (
      e.button ||
      !e.isPrimary ||
      busy ||
      done.current ||
      (e.target as HTMLElement).closest('input,select,dialog,textarea,[data-own]')
    )
      return
    commit(false)
    clickBlock.current = false
    start.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
  }
  function move(e: PointerEvent) {
    const s = start.current
    if (!s || s.id !== e.pointerId) return
    const x = e.clientX - s.x,
      y = e.clientY - s.y
    if (!s.axis) {
      if (Math.hypot(x, y) < 9) return
      s.axis = Math.abs(x) > Math.abs(y) ? 'x' : 'y'
      e.currentTarget.setPointerCapture(s.id)
      clickBlock.current = true
    }
    const dir = s.axis === 'x' ? (x < 0 ? 'left' : 'right') : y < 0 ? 'up' : 'down'
    set(moves[dir] ? { dir, distance: s.axis === 'x' ? x : y } : undefined)
  }
  function release(e: PointerEvent) {
    if (start.current?.id !== e.pointerId) return
    start.current = null
    if (
      !drag ||
      !moves[drag.dir] ||
      Math.abs(drag.distance) < Math.min(96, (vertical ? innerHeight : innerWidth) * 0.2)
    ) {
      set(undefined)
      return
    }
    const run = moves[drag.dir]![1]
    done.current = true
    set({
      ...drag,
      end: true,
      distance: Math.sign(drag.distance) * (vertical ? innerHeight : innerWidth),
    })
    timer.current = window.setTimeout(
      () => {
        commit(true)
        done.current = false
        set(undefined)
        run()
      },
      matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 205,
    )
  }
  const vertical = drag?.dir === 'up' || drag?.dir === 'down'
  const distance = drag?.distance || 0
  const action = drag && moves[drag.dir]
  const floating = mode === 'draft' && !vertical
  const shift = vertical ? 'translateY(' + distance + 'px)' : 'translateX(' + distance + 'px)'
  return (
    <main
      className={'deck ' + mode}
      onPointerDown={down}
      onPointerMove={move}
      onPointerCancel={() => {
        start.current = null
        set(undefined)
      }}
      onPointerUp={release}
      onClickCapture={(e) => {
        if (busy || done.current || (clickBlock.current && e.detail)) {
          e.preventDefault()
          e.stopPropagation()
          clickBlock.current = false
        }
      }}
    >
      {action && (
        <div aria-hidden className={'under ' + drag.dir}>
          {action[2] || <strong>{action[0]}</strong>}
        </div>
      )}
      <div
        className={
          'face ' +
          (drag ? 'moving ' : '') +
          (drag?.end ? 'exit' : '') +
          (floating ? ' floating' : '') +
          (committed ? ' committed' : '')
        }
        style={
          {
            transform: drag && !floating ? shift : undefined,
            '--shift': shift,
            '--turn': Math.max(-7, Math.min(7, distance * 0.012)) + 'deg',
          } as React.CSSProperties
        }
      >
        {children}
      </div>
      {busy && (
        <div role="status" className="busy">
          <span />
          {busy}
        </div>
      )}
    </main>
  )
}
const icons = {
  waste: 'M5 7h14m-11 0 1 14h6l1-14M10 4h4m-2 7v6',
  lighting: 'M4 20h8M8 20V7a4 4 0 0 1 8 0m-4 4 2-4h4l2 4zM16 14v4m-3-4-2 2m8-2 2 2',
  road: 'M4 21 9 3m6 0 5 18M12 5v2m0 4v3m0 4v3',
  park: 'M12 2 6 10h3l-5 7h16l-5-7h3zM12 17v5',
  other: 'M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12M12 7v4m0 3v.1',
}
export function Cover({ point, src }: { point: Pick<Job, 'category'>; src?: string | null }) {
  const [broken, setBroken] = useState<string>()
  if (src && broken !== src)
    return (
      <img className="photo" src={src} alt="" draggable={false} onError={() => setBroken(src)} />
    )
  const category = (point.category || 'other') as keyof typeof icons
  return (
    <div className={'photo symbol ' + category}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d={icons[category]} />
      </svg>
    </div>
  )
}
export function Tile({ job, open }: { job: Job; open: () => void }) {
  const [label, id] = states[job.status]
  return (
    <button className="tile" onClick={open}>
      <Cover point={job} src={job.photo_before_url} />
      <div className="tileTop">
        <span>{time(job.created_at)}</span>
        <i className={job.status} aria-label={label} title={label}>
          <Icon id={id} />
        </i>
      </div>
      <div className="tileText">
        <b>{nameOf(job)}</b>
        <small>{place(job)}</small>
      </div>
    </button>
  )
}
const clampSplit = (value: number) => Math.max(0, Math.min(100, value))

export function Pair({
  job,
  after,
  readOnly = false,
}: {
  job: Job
  after: string
  readOnly?: boolean
}) {
  const [pos, set] = useState(50)
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<{
    id: number
    x: number
    y: number
    start: number
    horizontal: boolean
  } | null>(null)
  const before = job.photo_before_url

  useEffect(() => {
    const el = frame.current
    if (!el || !before) return
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      const width = el.clientWidth
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? width : 1
      set((value) => clampSplit(value - (100 * e.deltaX * unit) / width))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [before])

  function down(e: PointerEvent<HTMLDivElement>) {
    if (!before || !e.isPrimary || e.button !== 0) return
    const handle = !!(e.target as Element).closest('[data-own]')
    // In a proof or review the rest of the photo belongs to the decision deck.
    if (!handle && !readOnly) return
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: pos, horizontal: handle }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    const dx = e.clientX - d.x
    if (!d.horizontal) {
      const dy = e.clientY - d.y
      if (Math.hypot(dx, dy) < 9) return
      if (Math.abs(dy) > Math.abs(dx)) {
        drag.current = null
        return // Allow an upward swipe to leave the read-only comparison.
      }
      d.horizontal = true
    }
    e.stopPropagation()
    set(clampSplit(d.start + (100 * dx) / e.currentTarget.clientWidth))
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === e.pointerId) drag.current = null
  }

  return (
    <div
      className="comparison"
      ref={frame}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
    >
      <Photo src={after} />
      {before && (
        <>
          <div className="before" style={{ clipPath: 'inset(0 ' + (100 - pos) + '% 0 0)' }}>
            <Photo src={before} />
          </div>
          <div className="seam" style={{ left: pos + '%' }} />
          <div
            className="splitHandle"
            style={{ left: 'clamp(24px, ' + pos + '%, 100% - 24px)' }}
            data-own
          >
            <span>
              <Icon id="compare" />
            </span>
            {/* Native range semantics and keyboard support, with a single pointer handler above. */}
            <input
              aria-label="Compare photos"
              type="range"
              value={Math.round(pos)}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => set(+e.target.value)}
            />
          </div>
        </>
      )}
      <div className="shade" />
      <div className="pairLabels">
        {job.photo_before_url ? <small>Before</small> : <span />}
        <small>After</small>
      </div>
      <div className="pairTitle">
        <h1>{nameOf(job)}</h1>
        {place(job)} · {time(job.created_at)}
        <br />
        {team(job.department)}
      </div>
    </div>
  )
}
export function Actions({
  left,
  right,
  cancel,
  accept,
  icon = 'check',
}: {
  left: string
  right: string
  cancel: () => void
  accept: () => void
  icon?: Glyph
}) {
  return (
    <footer>
      <button onClick={cancel}>
        <Icon id={left === 'Skip' || left === 'Queue' ? 'left' : 'retry'} />
        {left}
      </button>
      <button className="primary" onClick={accept}>
        {right}
        <Icon id={icon} />
      </button>
    </footer>
  )
}
