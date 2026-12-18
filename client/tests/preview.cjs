// Browser regression checks. Intercept every API call, including final filing.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const { readFileSync } = require('node:fs')

// Synthetic EXIF APP1 header. Camera time is 15:06 +01, GPS time is 14:06 UTC.
// The west longitude checks the sign. No private device metadata in the fixture.
function taggedPhoto() {
  const jpeg = readFileSync(path.join(__dirname, '../field/0.jpg'))
  const exif = Buffer.from(
    'RXhpZgAATU0AKgAAAAgAAodpAAQAAAABAAAAJoglAAQAAAABAAAAYAAAAAAAApADAAIAAAAUAAAARJARAAIAAAAHAAAAWAAAAAAyMDI1OjAzOjA0IDE1OjA2OjA3ACswMTowMAAAAAYAAQACAAAAAk4AAAAAAgAFAAAAAwAAAK4AAwACAAAAAlcAAAAABAAFAAAAAwAAAMYABwAFAAAAAwAAAN4AHQACAAAACwAAAPYAAAAAAAAAMAAAAAEAAAAMAAAAAQAAAB4AAAABAAAAEAAAAAEAAAAYAAAAAQAAAAAAAAABAAAADgAAAAEAAAAGAAAAAQAAAAcAAAABMjAyNTowMzowNAAA',
    'base64',
  )
  const app1 = Buffer.from([255, 225, 0, 0])
  app1.writeUInt16BE(exif.length + 2, 2)
  return {
    name: 'street.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([jpeg.subarray(0, 2), app1, exif, jpeg.subarray(2)]),
  }
}

const base = process.env.KAPUTT_URL || 'http://localhost:5173'
const btn = (p, name) => p.getByRole('button', { name, exact: true })
async function run() {
  const browser = await chromium.launch({ channel: process.env.CHANNEL })
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      permissions: [],
      geolocation: { latitude: 48.2, longitude: 16.3, accuracy: 4 },
    })
    const p = await context.newPage()
    p.setDefaultTimeout(5000)
    const errors = [],
      previews = [],
      reports = []
    let enabled = true,
      outcome = 'ok'
    p.on('pageerror', (e) => errors.push(e.message))
    await p.route('https://tile.openstreetmap.org/**', (r) => r.abort())
    await p.route(base + '/api/**', async (r) => {
      const req = r.request(),
        url = new URL(req.url()).pathname
      if (url === '/api/voice/status') return r.fulfill({ json: { show_and_tell: false } })
      if (url === '/api/health') return r.fulfill({ json: { ok: true, report_preview: enabled } })
      if (url === '/api/reports/preview' && req.method() === 'POST') {
        previews.push(req.postDataBuffer().toString('latin1'))
        if (outcome === 'slow') await new Promise((resolve) => setTimeout(resolve, 700))
        if (outcome === 'error')
          return r.fulfill({ status: 503, json: { code: 'preview_unavailable', detail: 'Unavailable' } })
        return r.fulfill({
          json: {
            dangerous: false,
            choices:
              outcome === 'empty'
                ? []
                : [
                    { title: 'Broken bench', department: 'MA42' },
                    { title: 'Loose litter', department: 'MA48' },
                    { title: 'Missing slats', department: 'MA42' },
                  ],
          },
        })
      }
      if (url === '/api/reports' && req.method() === 'POST') {
        reports.push(req.postDataBuffer().toString('latin1'))
        return r.fulfill({ status: 400, json: { code: 'invalid_input', detail: 'Filing intercepted' } })
      }
      errors.push(url)
      return r.abort()
    })
    const upload = () =>
      p.locator('input[type=file]').last().setInputFiles(path.join(__dirname, '../field/0.jpg'))
    const nativeShot = () =>
      p.locator('input[capture]').setInputFiles(path.join(__dirname, '../field/0.jpg'))
    await p.goto(base)
    await upload()
    await btn(p, 'Broken bench').waitFor()
    assert.equal(previews.length, 1)
    assert.match(previews[0], /name="photo"/)
    assert.match(previews[0], /name="citizen_id"/)
    assert.doesNotMatch(previews[0], /name="(lat|lng)"/)
    await btn(p, 'Next guess').tap()
    await btn(p, 'Loose litter').waitFor()
    await btn(p, 'Next guess').tap()
    await btn(p, 'Missing slats').waitFor()
    await btn(p, 'Next guess').tap()
    await btn(p, 'Broken bench').waitFor()
    assert.equal(previews.length, 1)
    await btn(p, 'Broken bench').tap()
    await p.getByLabel('Issue title').fill('Scattered bottles')
    await btn(p, 'Save').tap()
    await p.getByText('Set photo location', { exact: false }).waitFor()
    await btn(p, 'Send report').tap()
    await btn(p, 'Use my location').tap()
    await p.getByText('Location blocked.', { exact: false }).waitFor()
    await context.grantPermissions(['geolocation'])
    await btn(p, 'Use my location').tap()
    await p.waitForFunction(() => document.querySelector('[name="lat"]')?.value === '48.200000')
    await btn(p, 'Use location').tap()
    assert.equal(reports.length, 0)
    await btn(p, 'Send report').tap()
    await p.getByText('Filing intercepted').waitFor()
    assert.equal(reports.length, 1)
    assert.match(reports[0], /Scattered bottles/)
    assert.match(reports[0], /name="lat"\r\n\r\n48.2/)
    await btn(p, 'Retake').tap()
    outcome = 'error'
    await upload()
    await btn(p, 'Retry').waitFor()
    outcome = 'ok'
    await btn(p, 'Retry').tap()
    await btn(p, 'Broken bench').waitFor()
    await btn(p, 'Retake').tap()
    outcome = 'slow'
    await upload()
    await p.getByText('Checking photo…').waitFor()
    await btn(p, 'Retake').tap()
    outcome = 'empty'
    await upload()
    await btn(p, 'Add a note').waitFor()
    await p.waitForTimeout(800)
    await btn(p, 'Add a note').waitFor()
    enabled = false
    const count = previews.length
    await p.reload()
    await p.evaluate(() => {
      navigator.geolocation.getCurrentPosition = (ok, fail, options) => {
        window.precise = options.enableHighAccuracy
        window.gpsTimeout = options.timeout
        window.deliverFix = () => ok({ coords: { latitude: 50, longitude: 10, accuracy: 5 } })
        window.failFix = () => fail({ code: 3 })
      }
    })
    await nativeShot()
    await btn(p, 'Add a note').waitFor()
    assert.equal(await p.evaluate(() => window.precise), false)
    assert.equal(await p.evaluate(() => window.gpsTimeout), 30000)
    await p.evaluate(() => window.failFix())
    await btn(p, 'Send report').tap()
    await p.getByText('Location timed out.', { exact: false }).waitFor()
    await btn(p, 'Use my location').tap()
    const map = p.locator('.leaflet-container')
    await map.tap()
    const lat = Number(await p.getByLabel('Latitude').inputValue())
    const lng = Number(await p.getByLabel('Longitude').inputValue())
    assert(
      Math.abs(lat - 48.208) < 0.0005 && Math.abs(lng - 16.372) < 0.0005,
      'Visible map must be centered on Vienna',
    )
    await btn(p, 'Use my location').tap()
    await p.evaluate(() => window.failFix())
    assert.equal(Number(await p.getByLabel('Latitude').inputValue()), lat)
    await btn(p, 'Use my location').tap()
    await p.getByLabel('Latitude').fill('48.4')
    await p.getByLabel('Longitude').fill('16.1')
    await p.getByLabel('Reuse this pin in this tab').check()
    await btn(p, 'Use location').tap()
    await p.evaluate(() => window.deliverFix())
    const savedPin = p.getByText('Saved pin · 48.4000, 16.1000', { exact: false })
    await savedPin.waitFor()
    await p.reload()
    await p.evaluate(() => {
      window.calls = 0
      navigator.geolocation.getCurrentPosition = (ok, fail, opts) => {
        window.calls++
        ok({
          coords: { latitude: 48.22, longitude: 16.31, accuracy: opts.enableHighAccuracy ? 8 : 500 },
        })
      }
    })
    await upload()
    await savedPin.waitFor()
    assert.equal(await p.evaluate(() => window.calls), 0)
    await btn(p, 'Retake').tap()
    await p.locator('input[type=file]').last().setInputFiles(taggedPhoto())
    await p.getByText('Photo · 48.2083, -16.4000', { exact: false }).waitFor()
    assert.equal(await p.evaluate(() => window.calls), 0)
    await btn(p, 'Retake').tap()
    await upload()
    await savedPin.tap()
    await p.getByLabel('Reuse this pin in this tab').uncheck()
    await btn(p, 'Use location').tap()
    await btn(p, 'Retake').tap()
    await nativeShot()
    await p.getByText('48.2200, 16.3100', { exact: false }).waitFor()
    assert.equal(await p.evaluate(() => window.calls), 2)
    assert.equal(previews.length, count)
    assert.equal(reports.length, 1)
    enabled = true
    outcome = 'ok'
    await p.reload()
    await p.evaluate(() => {
      window.calls = 0
      navigator.geolocation.getCurrentPosition = () => {
        window.calls++
      }
    })
    await p.locator('input[type=file]').last().setInputFiles(taggedPhoto())
    await btn(p, 'Broken bench').waitFor()
    await p.getByText('Photo · 48.2083, -16.4000', { exact: false }).waitFor()
    await p.getByText(/Photo taken .*15:06/).waitFor()
    assert.equal(await p.evaluate(() => window.calls), 0)
    assert(!previews.at(-1).includes('Exif\x00'))
    assert.doesNotMatch(previews.at(-1), /2025:03:04|name="(lat|lng|text)"/)
    await btn(p, 'Send report').tap()
    await p.getByText('Filing intercepted').waitFor()
    assert.match(reports.at(-1), /name="lng"\r\n\r\n-16.4/)
    assert.match(reports.at(-1), /Photo taken 2025-03-04 15:06:07 \+01:00/)
    await p.getByText('Photo · 48.2083, -16.4000', { exact: false }).tap()
    await p.getByLabel('Longitude').fill('16.35')
    await btn(p, 'Use location').tap()
    await btn(p, 'Send report').tap()
    await p.getByText('Filing intercepted').waitFor()
    assert.match(reports.at(-1), /name="lng"\r\n\r\n16.35/)
    assert.deepEqual(errors, [])
    console.log('Passed preview, retry, retake, explicit send and location checks')
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
