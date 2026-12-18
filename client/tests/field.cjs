const { chromium } = require('playwright'),
  assert = require('node:assert')
const base = process.env.KAPUTT_URL || 'http://127.0.0.1:8000',
  token = process.env.ADMIN_TOKEN
assert(
  token && process.env.KAPUTT_TEST_DEMO === 'yes',
  'Use only an isolated demo database. Set ADMIN_TOKEN and KAPUTT_TEST_DEMO=yes.',
)
const log = []
async function swipe(p, x1, x2, y = 345, y2 = y) {
  await p.mouse.move(x1, y)
  await p.mouse.down()
  await p.mouse.move(x2, y2, { steps: 10 })
  await p.waitForTimeout(100)
  await p.mouse.up()
  await p.waitForTimeout(310)
}
const snap = (p, name) =>
  process.env.SHOTS ? p.screenshot({ path: process.env.SHOTS + '/' + name + '.jpg' }) : undefined
const btn = (p, name) => p.getByRole('button', { name, exact: true })
async function run() {
  const browser = await chromium.launch({ channel: process.env.CHANNEL })
  const setup = async () => {
    let p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    p.setDefaultTimeout(5800)
    p.on('pageerror', (e) => log.push(e.message))
    p.on('console', (e) => {
      if (e.type() === 'error') log.push(e.text() + ' ' + e.location().url)
    })
    return p
  }
  const r = await setup(),
    c = await setup()
  try {
    await r.goto(base)
    const open = await r.request.get(
      base + '/api/admin/reports?status=routed&status=in_progress&status=resolved',
      { headers: { 'X-Admin-Token': token } },
    )
    assert(open.ok() && !(await open.json()).length, 'Start with no open jobs')
    await r.waitForSelector('img.photo')
    await snap(r, 'k0')
    await btn(r, 'Take photo').tap()
    await btn(r, 'Send report').waitFor()
    await snap(r, 'k1')
    const title = await r.locator('h1').innerText()
    await swipe(r, 310, 40)
    assert.notEqual(await r.locator('h1').innerText(), title)
    await btn(r, 'Next guess').tap()
    await btn(r, 'Next guess').tap()
    await r.locator('h1 button').click()
    await r.getByLabel('Issue title').fill('Overflowing bin')
    await btn(r, 'Save').click()
    await swipe(r, 54, 300)
    await r.waitForURL(/reports\/\d+$/)
    const id = r.url().split('/').pop()
    console.log('Submitted', id)
    await btn(r, 'My reports').waitFor()
    await snap(r, 'k2')
    await c.goto(base + '/admin/department')
    await c.getByLabel('Admin token').fill(token)
    await btn(c, 'Sign in').click()
    await btn(c, 'Work queue').click()
    await snap(c, 'kQ')
    const job = c.locator('.tile').filter({ hasText: 'Overflowing bin' }).first()
    await job.click()
    await snap(c, 'k3')
    await swipe(c, 40, 300)
    await btn(c, 'After photo').click()
    await c.waitForSelector('img.photo')
    await snap(c, 'k4')
    await btn(c, 'Take photo').tap()
    await btn(c, 'Retake').click()
    await c.waitForSelector('img.photo')
    await btn(c, 'Take photo').tap()
    await btn(c, 'Send proof').waitFor()
    await snap(c, 'k5')
    await swipe(c, 195, 310, 420)
    assert(await c.locator('input[type=range]').evaluate((e) => e.valueAsNumber > 65))
    await swipe(c, 55, 310, 550)
    await btn(c, 'Compare').waitFor()
    await btn(r, 'Review fix').tap()
    await btn(r, 'Confirm fix').waitFor()
    await snap(r, 'k6')
    await swipe(r, 300, 30)
    await r.locator('textarea').fill('Missed a bag')
    await btn(r, 'Return to crew').tap()
    await c.getByText('Missed a bag').waitFor()
    await btn(c, 'After photo').tap()
    await c.waitForSelector('img.photo')
    await btn(c, 'Take photo').tap()
    await btn(c, 'Send proof').tap()
    await btn(r, 'Review fix').tap()
    await btn(r, 'Confirm fix').tap()
    await c.getByText('Done', { exact: true }).waitFor()
    await r.reload()
    await btn(r, 'Compare photos').waitFor()
    await snap(r, 'k7')
    await swipe(r, 90, 90, 600, 310)
    await r.waitForSelector('.tile')
    await snap(r, 'k8')
    await swipe(r, 90, 90, 600, 310)
    await btn(r, 'Take photo').waitFor()
    assert.deepEqual(log, [])
    console.log('Round trip complete')
  } catch (e) {
    console.log(log, await r.locator('body').innerText(), await c.locator('body').innerText())
    await snap(r, 'failR')
    await snap(c, 'failC')
    throw e
  } finally {
    await browser.close()
  }
}
run()
