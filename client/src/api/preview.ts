import { api } from './client'
import { demoMode, sampleTeams, type Preview } from './field'
import { getCitizenId } from '../citizen'

// Artur: see client/handoff/preview.py. No upload unless the server advertises
// the read-only operation or a test build explicitly enables it.
export async function supportsPreview() {
  if (demoMode) return false
  const flag = import.meta.env.VITE_FIELD_PREVIEW
  if (flag !== undefined) return flag === 'true'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3500)
  try {
    const health = await api<{ report_preview?: boolean }>('/api/health', {
      signal: controller.signal,
      cache: 'no-store',
    })
    return health.report_preview === true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

export async function previewPhoto(photo: Blob, signal: AbortSignal, text = '') {
  const body = new FormData()
  body.set('citizen_id', getCitizenId())
  body.set('photo', photo, 'issue.jpg')
  if (text) body.set('text', text)
  const result = await api<Preview>('/api/reports/preview', { method: 'POST', body, signal })
  if (
    typeof result?.dangerous !== 'boolean' ||
    !Array.isArray(result.choices) ||
    !result.choices.every((c) => typeof c?.title === 'string' && c.title.trim())
  )
    throw Error('Invalid preview')
  return result
}

export function samplePreview(sample: { category: string; candidates: string[] }): Preview {
  const department = sampleTeams[sample.category as keyof typeof sampleTeams]
  return { dangerous: false, choices: sample.candidates.map((title) => ({ title, department })) }
}

// Local fallback only for the Kaputt test archive. Each signature is a 16x16
// grayscale box average, encoded as base64. Compare pixels, never filenames or
// EXIF. The paired after shot guards against matching an already repaired scene.
export async function matchTestPhoto(photo: Blob): Promise<Preview | undefined> {
  const image = new Image()
  image.src = URL.createObjectURL(photo)
  try {
    await image.decode()
    if (image.naturalWidth !== image.naturalHeight) return
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 512
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0, 512, 512)
    const { data } = ctx.getImageData(0, 0, 512, 512)
    const cells = new Float32Array(256)
    for (let i = 0; i < data.length; i += 4) {
      const cell = Math.floor(i / (512 * 32 * 4)) * 16 + Math.floor((i % 2048) / 128)
      cells[cell] += (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 1024
    }
    function distance(key: string) {
      const reference = atob(key)
      return (
        cells.reduce((sum, value, i) => sum + Math.abs(value - reference.charCodeAt(i)), 0) /
        cells.length
      )
    }
    const { default: examples } = await import('../../field/testPhotos.json')
    const match = examples.find(({ before, after }) => {
      const error = distance(before)
      return error < 3 && error * 2 < distance(after)
    })
    if (match) return samplePreview(match)
  } finally {
    URL.revokeObjectURL(image.src)
  }
}
