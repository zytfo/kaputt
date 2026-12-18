export type PhotoInfo = {
  point?: { lat: number; lng: number }
  taken?: string
}

// Preserve the camera's wall clock when it didn't record a time zone. Parsing
// as a JS Date in the viewer's time zone would change some traveling photos.
function captureTime(value: unknown, offset: unknown) {
  if (typeof value !== 'string') return
  const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(value.trim())
  if (!match || match[1] === '0000') return
  const stamp = match[1] + '-' + match[2] + '-' + match[3] + 'T' + match[4]
  const date = new Date(stamp + 'Z')
  if (!Number.isFinite(date.valueOf()) || !date.toISOString().startsWith(stamp)) return
  const zone =
    typeof offset === 'string' && /^[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/.test(offset) ? offset : ''
  return stamp.replace('T', ' ') + (zone ? ' ' + zone : ' (camera time)')
}

export async function readPhotoInfo(file: File): Promise<PhotoInfo> {
  try {
    const { parse } = await import('exifr')
    const data = await parse(file, {
      reviveValues: false,
      translateValues: false,
      pick: [
        'GPSLatitude',
        'GPSLatitudeRef',
        'GPSLongitude',
        'GPSLongitudeRef',
        'DateTimeOriginal',
        'OffsetTimeOriginal',
        'GPSDateStamp',
        'GPSTimeStamp',
      ],
    })
    if (!data) return {}
    const { latitude: lat, longitude: lng, GPSLatitudeRef: ns, GPSLongitudeRef: ew } = data
    const point =
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      (lat !== 0 || lng !== 0) &&
      (ns === 'N' || ns === 'S') &&
      (ew === 'E' || ew === 'W')
        ? { lat, lng }
        : undefined
    let taken = captureTime(data.DateTimeOriginal, data.OffsetTimeOriginal)
    if (!taken && typeof data.GPSDateStamp === 'string' && Array.isArray(data.GPSTimeStamp)) {
      const clock = data.GPSTimeStamp.map((v: number) => String(Math.floor(v)).padStart(2, '0')).join(
        ':',
      )
      taken = captureTime(data.GPSDateStamp + ' ' + clock, '+00:00')
    }
    return { point, taken }
  } catch {
    // Metadata can be stripped, unsupported or corrupt even for a usable photo.
    return {}
  }
}

// Intake stores the note as description_raw. Never overwrite the filing time.
export function reportText(title: string, taken?: string) {
  return [title, taken && 'Photo taken ' + taken].filter(Boolean).join('\n')
}
export function captureNote(description?: string | null) {
  return description
    ?.split(/\r?\n/)
    .at(-1)
    ?.match(
      /^Photo taken (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} (?:[+-]\d{2}:\d{2}|\(camera time\)))$/,
    )?.[1]
}

// Keep the date legible on a phone without converting to the viewer's time zone.
export function photoTime(taken: string) {
  const day = new Date(taken.slice(0, 10) + 'T00:00:00Z')
  const label = day.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return 'Photo taken ' + label + ' · ' + taken.slice(11, 16)
}
