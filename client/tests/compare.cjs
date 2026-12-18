// Device demo only. Exercise a real touch drag in Chromium, not just a mouse on a small viewport.
const { chromium, firefox } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.KAPUTT_URL || 'http://127.0.0.1:5173'

async function run() {
  const gecko = process.env.CHANNEL === 'firefox'
  const browser = gecko
    ? await firefox.launch()
    : await chromium.launch({ channel: process.env.CHANNEL })
  try {
    const p = await browser.newPage({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 3,
      isMobile: !gecko,
      hasTouch: true,
    })
    p.setDefaultTimeout(7500)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name) => p.getByRole('button', { name, exact: true })
    const split = p.getByRole('slider', { name: 'Compare photos' })
    const value = () => split.evaluate((s) => s.valueAsNumber)
    const cdp = gecko ? null : await p.context().newCDPSession(p)
    async function drag(x, end, y = 458, bottom = y) {
      if (!cdp) {
        await p.mouse.move(x, y)
        await p.mouse.down()
        await p.mouse.move(end, bottom, { steps: 8 })
        await p.mouse.up()
        return
      }
      const touch = (type, touchPoints) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
      await touch('touchStart', [{ x, y }])
      for (let n = 1; n <= 8; n++) {
        await touch('touchMove', [{ x: x + ((end - x) * n) / 8, y: y + ((bottom - y) * n) / 8 }])
      }
      await touch('touchEnd', [])
    }

    // Record intermediate paint positions. A fight with the native range control
    // can otherwise pass a final-position assertion while visibly oscillating.
    async function checkDrag(from, to) {
      await p.evaluate(() => {
        const seam = document.querySelector('.seam')
        window.positions = [parseFloat(seam.style.left)]
        window.watch = new MutationObserver(() =>
          window.positions.push(parseFloat(seam.style.left)),
        )
        window.watch.observe(seam, { attributes: true, attributeFilter: ['style'] })
      })
      await drag(from, to)
      const positions = await p.evaluate(() => {
        window.watch.disconnect()
        return window.positions
      })
      assert(positions.length > 2)
      for (let i = 1; i < positions.length; i++) {
        assert(
          (positions[i] - positions[i - 1]) * (to - from) >= 0,
          'Reversed during drag: ' + positions,
        )
      }
    }

    await p.goto(base + '/worker?demo=1&job=3')
    await button('Compare').tap()
    assert.equal(await value(), 50)
    await checkDrag(206, 4)
    assert((await value()) < 4)
    assert((await split.boundingBox()).x >= 0)
    await checkDrag(24, 408)
    assert((await value()) > 90)
    const box = await split.boundingBox()
    assert(box.x + box.width <= 412)
    await drag(340, 140, 320)
    assert((await value()) < 50)
    await p.mouse.move(210, 390)
    const start = await value()
    await p.mouse.wheel(-120, 0)
    await p.waitForFunction(
      (v) => document.querySelector('input[type=range]').valueAsNumber > v,
      start,
    )
    const old = await value()
    await split.press('ArrowLeft')
    assert.equal(await value(), old - 1)
    await drag(100, 100, 640, 280)
    await p.getByRole('heading', { name: 'Work queue' }).waitFor()

    // Handle drags must never trigger the review actions on either side.
    await p.goto(base + '/reports/5/confirm?demo=1')
    await button('Confirm fix').waitFor()
    await drag(206, 400)
    assert((await value()) > 90)
    await drag(388, 5)
    assert((await value()) < 10)
    await button('Confirm fix').waitFor()
    assert.equal(await p.getByRole('dialog').count(), 0)
    assert.deepEqual(errors, [])
    console.log(
      'Passed comparison drag, edge recovery, photo swipe, wheel, keyboard and review isolation',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
