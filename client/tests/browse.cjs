const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.KAPUTT_URL || 'http://127.0.0.1:5173'
async function main() {
  const b = await chromium.launch({ channel: process.env.CHANNEL })
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const failures = [],
    paths = []
  const snap = async (name) => {
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/' + name + '.jpg' })
  }
  const button = (name) => p.getByRole('button', { name, exact: true })
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => failures.push(e.message))
  await p.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      paths.push(path)
      if (
        request.method() !== 'GET' ||
        !/^\/api\/(map\/reports|events\/stream|reports\/\d+)$/.test(path)
      ) {
        failures.push(request.method() + ' ' + path)
        return route.abort()
      }
      return route.continue()
    },
  )
  try {
    await p.goto(base + '/worker/reports', { waitUntil: 'domcontentloaded' })
    const tiles = p.locator('.tile')
    await tiles.first().waitFor()
    await p.waitForFunction(() =>
      Array.from(document.querySelectorAll('.tileTop span')).every(
        (el) => !el.textContent.startsWith('#'),
      ),
    )
    await snap('queue')
    const count = await tiles.count()
    assert(count > 0 && count <= 6)
    if (await button('Next page').isEnabled()) {
      await button('Next page').click()
      await button('Previous page').click()
    }
    await tiles.first().click()
    await button('All reports').waitFor()
    if (count > 1) {
      const before = p.url()
      await p.mouse.move(320, 370)
      await p.mouse.down()
      await p.mouse.move(42, 365, { steps: 10 })
      await p.waitForTimeout(100)
      await p.mouse.up()
      await p.waitForURL((u) => u.href !== before)
      await button('Previous report').click()
      await p.waitForURL(before)
    }
    await snap('report')
    await p.locator('.caption h1 button').click()
    await p.getByRole('link', { name: 'Directions' }).waitFor()
    await button('Close').click()
    await button('All reports').click()
    await button('Worker · Live').click()
    await p.getByLabel('Status').selectOption('in_progress')
    await p.getByRole('heading', { name: 'In progress', exact: true }).waitFor()
    await p.setViewportSize({ width: 1100, height: 760 })
    await p.waitForTimeout(500)
    await snap('wide')
    assert(paths.includes('/api/map/reports'))
    assert(paths.includes('/api/events/stream'))
    assert(paths.some((path) => path.startsWith('/api/reports/')))
    assert.equal(
      await p.getByText(/Take job|Send proof|Confirm fix|After photo|Still broken/).count(),
      0,
    )
    assert.deepEqual(failures, [])
    console.log('Passed live browser checks. All API requests used the public GET allowlist.')
  } catch (err) {
    await snap('failure')
    console.log(failures, paths.slice(0, 12))
    throw err
  } finally {
    await b.close()
  }
}
main()
