// Staged reports stay on this origin. One transaction per decision keeps two tabs in sync.
import scenes from '../../field/samples.json'
import { samplePhoto } from '../../field/photos'
import { sampleTeams, type FieldReport, type Review } from './field'
type Sample = (typeof scenes)[number]
type Entry = FieldReport & { sample?: number | null }
let database: Promise<IDBDatabase> | undefined
function connect() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('kaputt-field-demo', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('reports', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}
function encode(blob: Blob) {
  return new Promise<string>((ok, no) => {
    const reader = new FileReader()
    reader.onload = () => ok(String(reader.result))
    reader.onerror = () => no(reader.error)
    reader.readAsDataURL(blob)
  })
}
function record(
  r: Entry,
  message: string,
  actor: 'citizen' | 'department',
  at = new Date().toISOString(),
) {
  r.updated_at = at
  r.events.push({
    report_id: r.id,
    id: r.events.length + 1,
    actor,
    type: r.events.length ? 'status_changed' : 'submitted',
    message,
    created_at: at,
  })
}
async function create(
  id: number,
  photo: Blob,
  title: string,
  point: { lat: number; lng: number },
  scene?: Sample,
  ago = 0,
) {
  const category = (scene?.category || 'other') as keyof typeof sampleTeams
  const at = new Date(Date.now() - ago * 3600000).toISOString()
  const r: Entry = {
    id,
    status: 'routed',
    lat: point.lat,
    lng: point.lng,
    photo_before_url: await encode(photo),
    title: title || 'Public issue',
    address: scene?.place || 'Pinned location',
    category,
    department: sampleTeams[category],
    sample: scene?.photo,
    events: [],
    calls: [],
    priority: 1,
    source: 'app',
    reporter_count: 1,
    created_at: at,
    updated_at: at,
  }
  record(r, 'Demo report submitted', 'citizen', at)
  return r
}
async function seed() {
  const db = await connect()
  const count = await new Promise<number>((ok, no) => {
    const q = db.transaction('reports').objectStore('reports').count()
    q.onsuccess = () => ok(q.result)
    q.onerror = () => no(q.error)
  })
  if (count) return
  const rows = await Promise.all(
    scenes.slice(3).map(async (s, i) => {
      const r = await create(
        6 - i,
        await samplePhoto(s.photo, false),
        s.candidates[0],
        s,
        s,
        (i + 1) * 29,
      )
      if (i === 1 || i === 3 || i === 5) {
        r.status = i === 1 ? 'resolved' : 'verified'
        r.proof_id = crypto.randomUUID()
        r.photo_after_url = await encode(await samplePhoto(s.photo, true))
        record(
          r,
          'After photo received',
          'department',
          new Date(Date.parse(r.created_at) + 3600000).toISOString(),
        )
        if (r.status === 'verified')
          record(
            r,
            'Fix confirmed',
            'citizen',
            new Date(Date.parse(r.created_at) + 7200000).toISOString(),
          )
      }
      return r
    }),
  )
  await new Promise<void>((ok, no) => {
    const t = db.transaction('reports', 'readwrite'),
      store = t.objectStore('reports')
    const q = store.count()
    q.onsuccess = () => {
      if (!q.result) rows.forEach((r) => store.add(r))
    }
    t.oncomplete = () => ok()
    t.onabort = () => no(t.error)
  })
}
let ready: Promise<void> | undefined
async function store() {
  await (ready ??= seed())
  return connect()
}
export async function listDemo() {
  const db = await store()
  return new Promise<Entry[]>((ok, no) => {
    const q = db.transaction('reports').objectStore('reports').getAll()
    q.onsuccess = () => ok(q.result.reverse())
    q.onerror = () => no(q.error)
  })
}
async function transact(id: number, update?: (row: Entry) => void, initial?: Entry) {
  const db = await store()
  return new Promise<Entry>((ok, no) => {
    const t = db.transaction('reports', update || initial ? 'readwrite' : 'readonly')
    const table = t.objectStore('reports'),
      q = table.get(id)
    let row: Entry
    q.onsuccess = () => {
      row = initial || q.result
      try {
        if (!row) throw Error('Report unavailable')
        if (initial) table.add(initial)
        if (update) {
          update(row)
          table.put(row)
        }
      } catch (e) {
        t.abort()
        no(e)
      }
    }
    t.oncomplete = () => ok(row)
    t.onabort = () => no(t.error)
  })
}
export async function submitDemo(
  photo: Blob,
  title: string,
  point: { lat: number; lng: number },
  scene?: Sample,
  note?: string,
) {
  const id = Date.now()
  const draft = await create(id, photo, title, point, scene)
  draft.description_raw = note
  const report = await transact(id, undefined, draft)
  return { report, message: 'Demo · Sent to worker queue' }
}
export const demoReport = (id: number) => transact(id)
export async function workerAction(id: number, draft?: { attempt: string; blob: Blob }) {
  const after = draft ? await encode(draft.blob) : null
  return transact(id, (r) => {
    if (draft && r.proof_id === draft.attempt) return
    if (r.status !== (draft ? 'in_progress' : 'routed'))
      throw Error('This job has changed. Check the queue.')
    if (draft) {
      r.status = 'resolved'
      r.photo_after_url = after
      r.proof_id = draft.attempt
      r.review_note = null
    } else r.status = 'in_progress'
    record(r, draft ? 'After photo ready for review' : 'Job taken', 'department')
  })
}
export const reviewDemo = (id: number, review: Review) =>
  transact(id, (r) => {
    if (r.status !== 'resolved' || r.proof_id !== review.proof_id)
      throw Error('This photo has already been reviewed.')
    const fixed = review.decision === 'confirm'
    r.status = fixed ? 'verified' : 'in_progress'
    r.review_note = fixed ? null : review.note || 'Still broken'
    record(r, fixed ? 'Fix confirmed' : 'Returned to worker · ' + r.review_note, 'citizen')
  })
