const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.KAPUTT_URL || 'http://127.0.0.1:5173'

async function run() {
  const b = await chromium.launch({
    channel: process.env.CHANNEL,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  try {
    const p = await b.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      permissions: ['camera', 'geolocation'],
      geolocation: { latitude: 48.21, longitude: 16.4, accuracy: 3 },
    })
    p.setDefaultTimeout(7500)
    const button = (name) => p.getByRole('button', { name, exact: true })
    await p.route(base + '/api/**', (r) =>
      r.fulfill({ json: { report_preview: false, show_and_tell: false } }),
    )
    await p.goto(base)
    await button('Take photo').waitFor()
    assert.equal(await button('Live camera').count(), 0)
    const open = async () => {
      await button('Take photo').click()
      await p.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
      await p.evaluate(() => {
        window.track = document.querySelector('video').srcObject.getVideoTracks()[0]
      })
    }
    await open()
    await button('Close camera').click()
    await p.waitForFunction(() => window.track.readyState === 'ended')
    await open()
    await button('Take photo').click()
    await button('Retake').waitFor()
    await p.waitForFunction(() => window.track.readyState === 'ended')
    await button('Retake').click()
    await p.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('Denied', 'NotAllowedError')
      }
    })
    await button('Take photo').click()
    await p.getByText(/Tap Take photo again/).waitFor()
    for (const [label, capture] of [
      ['Take photo', 'environment'],
      ['Choose photo', null],
    ]) {
      const [picker] = await Promise.all([p.waitForEvent('filechooser'), button(label).click()])
      assert.equal(await picker.element().getAttribute('capture'), capture)
      await picker.setFiles([])
    }
    console.log(
      'Passed single camera entry, close, capture, track cleanup, native fallback and library',
    )
  } finally {
    await b.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
