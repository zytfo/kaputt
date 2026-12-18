const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.KAPUTT_URL || 'http://127.0.0.1:5173'
async function run() {
  const browser = await chromium.launch({ channel: process.env.CHANNEL })
  try {
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    p.setDefaultTimeout(5000)
    const btn = (name) => p.getByRole('button', { name, exact: true })
    await p.route(base + '/api/**', (r) =>
      r.fulfill({ json: r.request().url().endsWith('/health') ? { ok: true } : [] }),
    )
    await p.goto(base)
    const manifestUrl = await p.locator('link[rel=manifest]').getAttribute('href')
    const manifest = await (await p.request.get(new URL(manifestUrl, base).href)).json()
    assert.equal(manifest.display, 'standalone')
    assert.equal(manifest.scope, '/')
    const icons = await p.evaluate(
      async (icons) =>
        Promise.all(
          icons.map(async (icon) => {
            const image = new Image()
            image.src = icon.src
            await image.decode()
            return image.naturalWidth + 'x' + image.naturalHeight
          }),
        ),
      manifest.icons,
    )
    assert.deepEqual(icons, ['192x192', '512x512'])
    await btn('Kaputt').tap()
    await btn('Enter fullscreen').tap()
    await p.waitForFunction(() => document.fullscreenElement === document.documentElement)
    await btn('Kaputt').tap()
    await p.getByRole('link', { name: 'Worker', exact: true }).tap()
    await btn('Worker · Live').tap()
    await btn('Exit fullscreen').tap()
    await p.waitForFunction(() => !document.fullscreenElement)
    await p.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }))
    await p.goto(base)
    await btn('Kaputt').tap()
    await p.getByText('Hide address bar').tap()
    await p.getByText(/On iPhone/).waitFor()
    console.log('Passed manifest, icons, fullscreen entry, role switch, exit and fallback')
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
