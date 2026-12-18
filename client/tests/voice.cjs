// Vite dev server only. Use browser media devices with fake input, and stub
// the room transport so there are no contacts with LiveKit or live departments.
const { chromium, firefox } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const base = process.env.KAPUTT_URL || 'http://127.0.0.1:5173'
assert.match(base, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/)

async function run() {
  const useFirefox = process.env.CHANNEL === 'firefox'
  const b = useFirefox
    ? await firefox.launch({
        firefoxUserPrefs: {
          'media.navigator.streams.fake': true,
          'media.navigator.permission.disabled': true,
        },
      })
    : await chromium.launch({
        channel: process.env.CHANNEL,
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
      })
  try {
    const p = await b.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: !useFirefox,
      hasTouch: true,
      permissions: useFirefox ? ['geolocation'] : ['geolocation', 'microphone', 'camera'],
      geolocation: { latitude: 48.21, longitude: 16.4, accuracy: 3 },
    })
    p.setDefaultTimeout(10000)
    const click = (name) => p.getByRole('button', { name, exact: true }).click()
    const errors = [],
      sessions = []
    let receipt
    let busy = true,
      filed = false
    const row = {
      id: 76,
      title: 'Broken bench',
      status: 'routed',
      source: 'voice',
      department: 'MA42',
      address: 'Park',
      created_at: new Date().toISOString(),
      events: [],
    }
    p.on('pageerror', (e) => errors.push(e.message))
    await p.route(base + '/api/**', async (r) => {
      const url = new URL(r.request().url())
      const json = (body) => r.fulfill({ json: body })
      if (url.pathname === '/api/health') return json({ report_preview: false })
      if (url.pathname === '/api/voice/status') return json({ show_and_tell: true, language: 'en' })
      if (url.pathname === '/api/voice/sessions') {
        sessions.push(r.request().postDataJSON())
        if (busy) return r.fulfill({ status: 503, json: { code: 'voice_busy', detail: 'busy' } })
        return r.fulfill({
          status: 201,
          json: {
            livekit_url: 'wss://example.invalid',
            token: 'test',
            room: 'report-test',
            receipt_available: !!receipt,
          },
        })
      }
      if (url.pathname === '/api/voice/sessions/report-test/receipt') {
        assert.equal(url.searchParams.get('citizen_id'), sessions.at(-1).citizen_id)
        return receipt === 'lost'
          ? r.fulfill({ status: 404, json: { code: 'not_found' } })
          : json(receipt)
      }
      if (
        url.pathname === '/api/reports' &&
        url.searchParams.has('citizen_id') &&
        r.request().method() === 'GET'
      )
        return json(filed ? [row] : [])
      if (url.pathname === '/api/reports/76') return json(row)
      errors.push(url.pathname)
      return r.abort()
    })
    await p.route('**/tile.openstreetmap.org/**', (r) => r.abort())
    await p.route('**/src/pages/VoiceCall.tsx*', async (r) => {
      const res = await r.fetch()
      const js = await res.text()
      await r.fulfill({
        response: res,
        body:
          js.replace('new Room()', 'makeTestRoom()') +
          `
        window.tracks = []
        function makeTestRoom(){
        const room=new Room()
        window.agentEnd=()=>room.emit(RoomEvent.ParticipantDisconnected, {identity:'percept-1-test'})
        const register = room.registerTextStreamHandler
        room.registerTextStreamHandler = function(topic, cb) {
          window.caption = cb
          return register.call(this,topic,cb)
        }
        room.connect = async function(url, token) {
          if (url !== 'wss://example.invalid' || token !== 'test') throw Error('Invalid session')
          this.localParticipant.publishTrack = async (track,opts) => {
            window.tracks.push([track,opts.source])
            if(track.kind === 'audio') {
              this.emit(RoomEvent.TrackSubscribed, {kind: 'audio', attach: el => el.srcObject=new MediaStream([track])}, {}, {identity:'percept-1-test'})
              window.caption({readAll: async () => 'What is broken?'},{identity:'percept-1-test'})
            }
          }
        }
        return room
        }
      `,
      })
    })
    await p.goto(base)
    await p.getByRole('heading', { name: /What needs/ }).waitFor()
    await p.getByRole('button', { name: 'Talk to agent' }).waitFor()
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/voice-entry.png' })
    await click('Talk to agent')
    assert.equal(sessions.length, 0)
    await p.evaluate(() => {
      const devices = navigator.mediaDevices
      const getMedia = devices.getUserMedia.bind(devices)
      window.requests = []
      window.rejectDevice = 'microphone'
      devices.getUserMedia = async (constraints) => {
        if (constraints.audio && constraints.video) throw Error('Combined request')
        const device = constraints.audio ? 'microphone' : 'camera'
        window.requests.push(device)
        if (device === window.rejectDevice) throw new DOMException('Blocked', 'NotAllowedError')
        if (window.rejectDevice === 'missing') return new MediaStream()
        const stream = await getMedia(constraints)
        if (constraints.audio) window.mic = stream.getAudioTracks()[0]
        return stream
      }
    })
    await click('Start call')
    await p.getByText(/Microphone blocked/).waitFor()
    assert.deepEqual(await p.evaluate(() => window.requests), ['microphone'])
    await p.evaluate(() => {
      window.rejectDevice = 'missing'
    })
    await click('Start call')
    await p.getByText(/Microphone unavailable/).waitFor()
    await p.evaluate(() => {
      window.rejectDevice = 'camera'
    })
    await click('Start call')
    await p.getByText(/Camera blocked/).waitFor()
    assert.equal(await p.evaluate(() => window.mic.readyState), 'ended')
    assert.equal(sessions.length, 0)
    await p.evaluate(() => {
      window.rejectDevice = ''
    })
    // An OS prompt can resolve after the resident has already backed out.
    await p.evaluate(() => {
      const devices = navigator.mediaDevices
      const original = devices.getUserMedia.bind(devices)
      devices.getUserMedia = (constraints) =>
        new Promise((resolve) => {
          window.allowLate = async () => {
            devices.getUserMedia = original
            window.late = await original(constraints)
            resolve(window.late)
          }
        })
    })
    await click('Start call')
    await click('End call')
    await p.evaluate(() => window.allowLate())
    await p.waitForFunction(() => window.late.getTracks().every((t) => t.readyState === 'ended'))
    assert.equal(sessions.length, 0)
    await click('Talk to agent')
    await click('Start call')
    await p.getByText(/All agents are busy/).waitFor()
    const citizen_id = await p.evaluate(() => localStorage.getItem('kaputt.citizen_id'))
    assert.deepEqual(sessions[0], { citizen_id, lat: 48.21, lng: 16.4 })
    busy = false
    await click('Start call')
    await p.getByText(/What is broken/).waitFor()
    assert.deepEqual(await p.evaluate(() => window.tracks.map(([, source]) => source).sort()), [
      'camera',
      'microphone',
    ])
    await click('End call')
    assert.equal(
      await p.evaluate(() => window.tracks.every(([t]) => t.readyState === 'ended')),
      true,
    )
    await click('Close')
    await p.evaluate(() => {
      window.requests = []
      window.rejectDevice = 'camera'
      const capture = HTMLCanvasElement.prototype.captureStream
      HTMLCanvasElement.prototype.captureStream = function (...args) {
        const stream = capture.apply(this, args)
        window.photoTrack = stream.getVideoTracks()[0]
        return stream
      }
    })
    await p.locator('input[type=file]').last().setInputFiles(path.join(__dirname, '../field/0.jpg'))
    await p.getByRole('button', { name: 'Retake' }).waitFor()
    await click('Talk to agent')
    await click('Set location')
    await p.getByLabel('Latitude').fill('48.23')
    await p.getByLabel('Longitude').fill('16.35')
    await click('Use location')
    await click('Start call')
    await p.getByText(/What is broken/).waitFor()
    assert.deepEqual(await p.evaluate(() => window.requests), ['microphone'])
    assert.deepEqual(sessions[2], { citizen_id, lat: 48.23, lng: 16.35 })
    await p.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
    assert.equal(
      await p.evaluate(() => window.tracks.some(([track]) => track === window.photoTrack)),
      true,
    )
    filed = true
    await click('End & view report')
    await p.waitForURL('**/reports/76')
    assert.equal(
      await p.evaluate(() => window.tracks.every(([t]) => t.readyState === 'ended')),
      true,
    )
    // The existing album already contains #76. Only the room receipt can
    // distinguish a match to it from a conversation that filed nothing.
    const talk = async () => {
      await p.goto(base)
      await click('Talk to agent')
      await click('Start call')
      await p.getByText(/What is broken/).waitFor()
    }
    receipt = { ended: false, attempts: [] }
    await talk()
    await p.getByText('No report filed yet').waitFor()
    receipt = { ended: true, attempts: [] }
    await p.evaluate(() => window.agentEnd())
    await p.getByText('Call ended').waitFor()
    await p.getByText('No report filed', { exact: true }).waitFor()
    assert.equal(await p.getByText(/View report #/).count(), 0)
    await click('Close')

    receipt = 'lost'
    await talk()
    await click('End call')
    await p.getByText(/Couldn’t verify/).waitFor()
    const result = {
      outcome: 'merged',
      report_id: 76,
      title: row.title,
      message: 'You already reported this.',
      emergency: null,
    }
    receipt = { ended: true, attempts: [result] }
    await click('Check again')
    await p.getByText(/Existing report #76/).waitFor()
    await click('View report #76')
    await p.getByText(result.message).waitFor()

    receipt = { ended: false, attempts: [{ outcome: 'filing' }] }
    await talk()
    await p.getByText('Filing report…').waitFor()
    await click('End call')
    await p.getByText('Call ended').waitFor()
    assert.equal(
      await p.evaluate(() => window.tracks.every(([t]) => t.readyState === 'ended')),
      true,
    )
    receipt = {
      ended: true,
      attempts: [
        {
          ...result,
          outcome: 'created',
          message: 'Sent to City Gardens.',
          emergency: { phone: '112', message: 'Call emergency services if at risk.' },
        },
      ],
    }
    await p.getByText(/Report filed #76/).waitFor()
    await p.getByText('Sent to City Gardens.').waitFor()
    assert.equal(await p.getByRole('link', { name: 'Call 112' }).getAttribute('href'), 'tel:112')
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/voice-receipt.png' })
    assert.deepEqual(errors, [])
    console.log(
      'Voice passed: microphone and camera permissions, consent, busy, retry, live camera, captions, hangup, photo track, pin, album',
    )
  } finally {
    await b.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
