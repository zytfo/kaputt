// All responses are fixtures. No registry writes, wallet, or external navigation.
const { chromium, firefox } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.KAPUTT_URL || 'http://127.0.0.1:5173'
const url = 'https://testnet.snowtrace.io/tx/'
const at = '2026-12-11T12:45:00Z'
const reports = [1, 2, 3, 4, 5, 6, 7].map((id) => ({
  id,
  title: [
    'Pothole',
    'Broken bench',
    'Overflowing bin',
    'Broken streetlight',
    'Loose paving',
    'Fallen branch',
    'Litter',
  ][id - 1],
  category: ['road', 'park', 'waste', 'lighting'][(id - 1) % 4],
  status: id === 1 ? 'verified' : 'routed',
  created_at: at,
  department: 'MA28',
  address: 'Schottenring, Vienna',
  events: [{ id: 1, type: 'created', message: 'Issue reported', created_at: at }],
  photo_before_url: null,
  chain: id % 2 ? { tx_hash: '0x1', explorer_url: url + '0x1' } : null,
}))
const filing = {
  kind: 'file',
  status: 'routed',
  tx_hash: '0x1',
  explorer_url: url + '0x1',
  anchored_at: at,
}
const change = {
  ...filing,
  anchored_at: '2026-12-14T09:28:00Z',
  kind: 'status',
  status: 'verified',
  tx_hash: '0x2',
  explorer_url: url + '0x2',
}
const stats = {
  network: 'fuji',
  contract_url: 'https://testnet.snowtrace.io/address/0xabc',
  as_of: at,
  events: 75,
  departments: [
    ['MA28', 15, 15, 1, 5, 8.1],
    ['MA33', 20, 20, 1, 4, 6.4],
    ['MA42', 12.5, 12.5, 2, 4, 4.2],
    ['MA48', 8.7, 8.2, 3, 7, 7.4],
    ['OPERATOR', null, null, 0, 3, 1.2],
  ].map(([department, avg_days_to_fix, median_days_to_fix, fixed, open, oldest_open_days]) => ({
    department,
    avg_days_to_fix,
    median_days_to_fix,
    fixed,
    open,
    oldest_open_days,
  })),
}

async function run() {
  const browser =
    process.env.CHANNEL === 'firefox'
      ? await firefox.launch()
      : await chromium.launch({ channel: process.env.CHANNEL })
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  p.setDefaultTimeout(6000)
  const failures = []
  p.on('pageerror', (err) => failures.push(err.message))
  const snap = async (name) => {
    if (process.env.SHOTS)
      await p.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true })
  }
  const link = (name) => p.getByRole('link', { name, exact: true })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  let trail = { network: 'fuji', filed: null, matches: null, pending: 1, statuses: [] }
  let statsError = true
  let trailLoads = 0
  await p.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor(url) {
        super()
        this.url = url
        window.stream = this
      }
      close() {
        this.closed = true
      }
    }
  })
  const anchor = () =>
    p.evaluate(() =>
      window.stream.dispatchEvent(
        new MessageEvent('report_event', {
          data: JSON.stringify({ type: 'chain_anchored', report_id: 1 }),
        }),
      ),
    )
  await p.route(base + '/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'GET') failures.push(path)
    if (path === '/api/reports') return route.fulfill({ json: reports })
    if (path === '/api/reports/1/chain') {
      trailLoads++
      return route.fulfill({ json: trail })
    }
    if (/^\/api\/reports\/\d+$/.test(path))
      return route.fulfill({ json: reports[+path.split('/').pop() - 1] })
    if (path === '/api/chain/departments')
      return route.fulfill(statsError ? { status: 503, json: {} } : { json: stats })
    if (path === '/api/health' || path === '/api/voice/status') return route.fulfill({ json: {} })
    failures.push(path)
    return route.abort()
  })
  try {
    await p.goto(base + '/city')
    await btn('Try again').waitFor()
    statsError = false
    await btn('Try again').tap()
    await p.getByText('No fixes yet').waitFor()
    assert.equal(await p.evaluate(() => localStorage.getItem('kaputt.citizen_id')), null)
    assert.deepEqual(await p.locator('.rankTitle strong').allTextContents(), [
      '20 days',
      '15 days',
      '12.5 days',
      '8.7 days',
    ])
    assert.equal(await link('View contract on Snowtrace').getAttribute('href'), stats.contract_url)
    await snap('city')
    await p.setViewportSize({ width: 320, height: 630 })
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await link('View contract on Snowtrace').scrollIntoViewIfNeeded()
    assert(await p.evaluate(() => scrollY > 0))
    await snap('narrow')
    await link('Kaputt').tap()
    await btn('Kaputt').tap()
    await link('Vienna repair times').tap()
    await p.getByText('20 days', { exact: true }).first().waitFor()
    await p.setViewportSize({ width: 390, height: 844 })
    await p.goto(base + '/reports')
    const badges = link('Verified on-chain')
    await badges.first().waitFor()
    assert.equal(await badges.count(), 3)
    assert.equal(await badges.first().getAttribute('href'), filing.explorer_url)
    await snap('album')
    await btn('Next page').tap()
    assert.equal(await badges.count(), 1)
    await btn('Previous page').tap()
    await p.locator('.tile').first().tap()
    await btn('Done').waitFor()
    assert.equal(await badges.count(), 1)
    await snap('report')
    await btn('Done').tap()
    await p.getByText('Issue reported').waitFor()
    assert.equal(trailLoads, 0)
    await btn('Check on the blockchain').tap()
    await p.getByText('Being recorded…').waitFor()
    assert.equal(await p.evaluate(() => window.stream.url), '/api/events/stream?report_id=1')
    trail = { ...trail, matches: true, pending: 0, filed: filing, statuses: [change] }
    await anchor()
    await p.getByText(/has not been changed/).waitFor()
    assert.deepEqual(await p.locator('dialog a').evaluateAll((as) => as.map((a) => a.href)), [
      filing.explorer_url,
      change.explorer_url,
    ])
    await snap('trail')
    trail = { ...trail, matches: false, pending: 1 }
    await anchor()
    await p.getByRole('alert').waitFor()
    await p.getByText('Being recorded…').waitFor()
    trail = {
      network: 'fake',
      matches: true,
      pending: 0,
      filed: { ...filing, explorer_url: null },
      statuses: [],
    }
    await anchor()
    await p.getByText(/Test ledger/).waitFor()
    assert.equal(await p.locator('dialog a').count(), 0)
    await btn('Close').tap()
    await p.waitForFunction(() => window.stream.closed)
    await btn('Next report').tap()
    await p.waitForURL(/reports\/2$/)
    await btn('Submitted').waitFor()
    assert.equal(await badges.count(), 0)
    assert.deepEqual(failures, [])
    console.log('Passed city, gallery, links, pending, live refresh, mismatch, offline and cleanup')
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
