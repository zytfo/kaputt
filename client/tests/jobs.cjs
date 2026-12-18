// Writes real reports. Use a disposable local FastAPI database with fake providers only.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const base = process.env.KAPUTT_ISOLATED_URL || ''
assert.match(
  base,
  /^http:\/\/(127\.0\.0\.1|localhost):\d+$/,
  'Point KAPUTT_ISOLATED_URL at an isolated local FastAPI instance',
)
const btn = (p, name) => p.getByRole('button', { name, exact: true })
const upload = (p, n) =>
  p
    .locator('input[type=file]')
    .last()
    .setInputFiles(path.join(__dirname, '../field/' + n + '.jpg'))
async function swipe(p, right) {
  await p.mouse.move(right ? 48 : 335, 330)
  await p.mouse.down()
  await p.mouse.move(right ? 335 : 48, 330, { steps: 12 })
  await p.mouse.up()
}
async function run() {
  const browser = await chromium.launch({ channel: process.env.CHANNEL })
  const errors = []
  const device = async () => {
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      permissions: ['geolocation'],
      geolocation: {
        latitude: 48.2 + Math.random() / 20,
        longitude: 16.3 + Math.random() / 20,
        accuracy: 4,
      },
    })
    p.setDefaultTimeout(9000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (req) => {
      if (/\/api\/admin|\/verify$/.test(req.url())) errors.push(req.url())
    })
    return p
  }
  try {
    const r = await device(),
      a = await device(),
      b = await device()
    const spec = await (await r.request.get(base + '/openapi.json')).json()
    assert(spec.paths['/api/worker/reports'])
    await r.goto(base)
    await r.locator('input[capture]').setInputFiles(path.join(__dirname, '../field/0.jpg'))
    await r.locator('h1 button').tap()
    await r.getByLabel('Issue title').fill('Broken bin')
    await btn(r, 'Save').tap()
    await btn(r, 'Send report').tap()
    await r.waitForURL(/reports\/\d+$/)
    const id = r.url().split('/').pop()
    const job = base + '/worker?job=' + id
    const detail = async () => (await r.request.get(base + '/api/reports/' + id)).json()
    const claim = async (p) => {
      await p.goto(job)
      await btn(p, 'Take job').waitFor()
      const response = p.waitForResponse((resp) => resp.url().endsWith('/claim'))
      return { p, response }
    }
    const contenders = await Promise.all([claim(a), claim(b)])
    await Promise.all(contenders.map(({ p }) => swipe(p, true)))
    const codes = await Promise.all(
      contenders.map(async ({ response }) => (await response).status()),
    )
    assert.deepEqual([...codes].sort(), [200, 409])
    const worker = contenders[codes.indexOf(200)].p
    await contenders[codes.indexOf(409)].p.getByText('Another worker took this job.').waitFor()
    await btn(worker, 'After photo').waitFor()
    await worker.reload()
    await btn(worker, 'After photo').tap()
    await upload(worker, 1)
    await btn(worker, 'Send proof').waitFor()
    // Drop the reply after a successful write. Retry must reuse the attempt UUID.
    await worker.route(
      '**/proof',
      async (route) => {
        const response = await route.fetch()
        assert.equal(response.status(), 201)
        await route.abort()
      },
      { times: 1 },
    )
    await btn(worker, 'Send proof').tap()
    await worker.locator('.toast.alert').waitFor()
    await btn(worker, 'Send proof').tap()
    await worker.getByText('Awaiting confirmation', { exact: true }).waitFor()
    assert.equal((await detail()).proofs.length, 1)
    await btn(r, 'Review fix').tap()
    await btn(r, 'Still broken').waitFor()
    await swipe(r, false)
    await r.locator('textarea').fill('Please clear the bags')
    const sent = r.waitForRequest((req) => req.url().endsWith('/review'))
    await btn(r, 'Return to crew').tap()
    const first = (await sent).postDataJSON()
    await worker.getByText('Please clear the bags').waitFor()
    await btn(worker, 'After photo').tap()
    await upload(worker, 2)
    await btn(worker, 'Send proof').tap()
    await worker.getByText('Awaiting confirmation', { exact: true }).waitFor()
    const stale = await r.request.post(base + '/api/reports/' + id + '/review', {
      data: { ...first, decision: 'confirm' },
    })
    assert.equal(stale.status(), 409)
    await btn(r, 'Review fix').tap()
    await btn(r, 'Confirm fix').waitFor()
    await swipe(r, true)
    await r.getByText('Fix confirmed', { exact: true }).waitFor()
    await worker.getByText('Done', { exact: true }).waitFor()
    await worker.getByText('Reporter confirmed your fix').waitFor()
    await worker.reload()
    await worker.getByText('Reporter confirmed your fix').waitFor()
    await btn(worker, 'Work queue').tap()
    await worker.locator('nav [aria-pressed=true]').filter({ hasText: 'Done' }).waitFor()
    await worker.locator('.tile').filter({ hasText: 'Broken bin' }).tap()
    await btn(worker, 'Compare').tap()
    await worker.getByRole('slider', { name: 'Compare photos' }).waitFor()
    const other = contenders[codes.indexOf(409)].p
    await other.goto(job)
    await other.getByText('Job no longer in your queue').waitFor()
    const final = await detail()
    assert.equal(final.status, 'verified')
    assert.deepEqual(
      final.proofs.map((p) => p.review),
      ['returned', 'confirmed'],
    )
    assert.deepEqual(errors, [])
    console.log(
      'Passed concurrent claims, worker reload, lost response, return, retry, stale review and personal history',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
