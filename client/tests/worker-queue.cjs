// Device demo and intercepted worker queue. A second tab plays the reporter without touching the live API.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.KAPUTT_URL || 'http://127.0.0.1:5173'
const btn = (p, name) => p.getByRole('button', { name, exact: true })
async function run() {
  const browser = await chromium.launch({ channel: process.env.CHANNEL })
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      permissions: ['geolocation'],
      geolocation: { latitude: 48.217, longitude: 16.397, accuracy: 5 },
    })
    context.setDefaultTimeout(9500)
    const errors = []
    context.on('weberror', (e) => errors.push(e.error().message))
    await context.route(base + '/api/**', (route) => {
      errors.push(route.request().url())
      return route.abort()
    })
    const p = await context.newPage()
    const snap = async (name) => {
      if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/' + name + '.png' })
    }
    await p.addInitScript(() => {
      const locate = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
      window.fixes = 0
      navigator.geolocation.getCurrentPosition = (...args) => {
        window.fixes++
        return locate(...args)
      }
    })
    await p.goto(base + '/worker?demo=1')
    const titles = p.locator('.tile b')
    await titles.first().waitFor()
    assert.deepEqual(await titles.allTextContents(), [
      'Streetlight out',
      'Bent bollard',
      'Fallen branch',
    ])
    assert.equal(await p.evaluate(() => window.fixes), 0)
    await btn(p, 'Near me').tap()
    await btn(p, 'Nearest first').waitFor()
    assert.equal(await titles.first().textContent(), 'Fallen branch')
    assert.match(await p.locator('.tile').first().innerText(), /<50 m/)
    await snap('workerOpen')
    await btn(p, 'Nearest first').tap()
    assert.equal(await titles.first().textContent(), 'Streetlight out')
    await p.locator('nav button').filter({ hasText: 'My jobs' }).tap()
    await p.getByText('In review').waitFor()
    assert.deepEqual(await titles.allTextContents(), ['Dumped cardboard'])
    await snap('workerMine')
    const reporter = await context.newPage()
    await reporter.goto(base + '/reports/5/confirm?demo=1')
    await btn(reporter, 'Confirm fix').tap()
    await reporter.getByText('Fix confirmed', { exact: true }).waitFor()
    await p.bringToFront()
    const notice = p.locator('.matchNotice button').first()
    await notice.waitFor()
    await snap('workerNotice')
    await notice.tap()
    await p.locator('.match.fresh').waitFor()
    await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
    await snap('workerMatch')
    await btn(p, 'Work queue').tap()
    assert.deepEqual(await titles.allTextContents(), [
      'Dumped cardboard',
      'Abandoned bike',
      'Graffiti',
    ])
    await snap('workerDone')
    await titles.first().tap()
    await btn(p, 'Compare').tap()
    await p.getByRole('slider', { name: 'Compare photos' }).waitFor()
    // Stub the queue to exercise paging, missing photos and denied location.
    const jobs = Array.from({ length: 9 }, (_, i) => ({
      id: i + 1,
      title: 'Lamp ' + (i + 1),
      category: 'lighting',
      department: 'MA33',
      address: 'Am Hof',
      lat: 48.211,
      lng: 16.368,
      status: 'routed',
      assignment: 'available',
      created_at: new Date().toISOString(),
      review: { state: 'none' },
    }))
    jobs.push(
      { ...jobs[0], id: 21, assignment: 'mine', status: 'in_progress', title: 'Active job' },
      {
        ...jobs[1],
        id: 22,
        assignment: 'mine',
        status: 'in_progress',
        title: 'Returned job',
        review: { state: 'returned', note: 'Lamp is out of frame' },
        proof: { review: 'returned', ai_check: { fixed: false, reason: 'Lamp is out of frame' } },
      },
    )
    let outage = true
    await p.route(base + '/api/worker/reports', (route) =>
      outage
        ? route.fulfill({
            status: 502,
            contentType: 'text/html',
            body: '<html>Gateway error</html>',
          })
        : route.fulfill({ json: jobs }),
    )
    await p.goto(base + '/worker')
    await p.getByText('Can’t load jobs').waitFor()
    assert.equal(await p.locator('nav small').count(), 0)
    assert.equal(await p.getByText('No open jobs').count(), 0)
    assert.equal(await p.getByText('Error', { exact: true }).count(), 0)
    await snap('workerUnavailable')
    outage = false
    await btn(p, 'Retry now').tap()
    await titles.first().waitFor()
    assert.equal(await titles.count(), 6)
    // Keep the last good page during an outage, then clear the notice without a tap.
    outage = true
    const reconnecting = p.getByText('Showing previous jobs. Reconnecting…')
    await reconnecting.waitFor()
    assert.equal(await titles.count(), 6)
    outage = false
    await reconnecting.waitFor({ state: 'detached' })
    await p.evaluate(() => {
      navigator.geolocation.getCurrentPosition = (_, fail) => fail({ code: 1 })
    })
    await btn(p, 'Near me').tap()
    await p.getByRole('alert').waitFor()
    await btn(p, 'Dismiss message').tap()
    await snap('workerNoPhoto')
    await p.mouse.move(344, 300)
    await p.mouse.down()
    await p.mouse.move(46, 300, { steps: 10 })
    await p.mouse.up()
    await p.locator('.face').getByText('Lamp 7', { exact: true }).waitFor()
    assert.equal(await titles.count(), 3)
    await titles.last().tap()
    await btn(p, 'Work queue').tap()
    assert.equal(await titles.first().textContent(), 'Lamp 7')
    await btn(p, 'Previous page').tap()
    await p.setViewportSize({ width: 1024, height: 768 })
    await p.getByText('Lamp 8', { exact: true }).waitFor()
    assert.equal(await titles.count(), 8)
    await btn(p, 'Next page').tap()
    assert.equal(await titles.first().textContent(), 'Lamp 9')
    await snap('workerLast')
    await p.locator('nav button').filter({ hasText: 'My jobs' }).tap()
    assert.deepEqual(await titles.allTextContents(), ['Returned job', 'Active job'])
    await p.getByText('Retake photo', { exact: true }).tap()
    await p.getByText('Lamp is out of frame').waitFor()
    await btn(p, 'After photo').waitFor()
    await btn(p, 'Work queue').tap()
    await p.locator('nav button').filter({ hasText: 'Done' }).tap()
    await p.getByText('No confirmed fixes yet').waitFor()
    assert.deepEqual(errors, [])
    console.log(
      'Passed opt-in distance sorting, job groups, reporter match and before/after history',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
