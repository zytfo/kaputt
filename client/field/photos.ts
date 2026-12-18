const sheets = [
  new URL('./0.jpg', import.meta.url),
  new URL('./1.jpg', import.meta.url),
  new URL('./2.jpg', import.meta.url),
]
export async function jpeg(source: HTMLVideoElement | HTMLImageElement, sample?: number, after = false) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight
  const w = sample === undefined ? width : Math.floor(width / 3),
    h = sample === undefined ? height : Math.floor(height / 2)
  if (!w || !h) throw Error('Camera is still starting')
  const pad = sample === undefined ? 0 : 3
  const canvas = document.createElement('canvas'),
    scale = Math.min(1, 1920 / Math.max(w, h))
  canvas.width = w * scale
  canvas.height = h * scale
  canvas
    .getContext('2d')!
    .drawImage(
      source,
      sample === undefined ? 0 : (sample % 3) * w + pad,
      after && sample !== undefined ? h + pad : pad,
      w - 2 * pad,
      h - 2 * pad,
      0,
      0,
      canvas.width,
      canvas.height,
    )
  return new Promise<Blob>((ok, no) =>
    canvas.toBlob((blob) => (blob ? ok(blob) : no(Error('Invalid photo'))), 'image/jpeg', 0.9),
  )
}
export async function fromFile(file: File) {
  const image = new Image()
  image.src = URL.createObjectURL(file)
  try {
    await image.decode()
    return await jpeg(image)
  } finally {
    URL.revokeObjectURL(image.src)
  }
}

export async function samplePhoto(sample: number, after: boolean) {
  const img = new Image()
  img.src = sheets[Math.floor(sample / 3)].href
  await img.decode()
  return jpeg(img, sample, after)
}
