const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const sourcePath = path.join(__dirname, '../web/ProgressBars.vue')

function loadSetup() {
  const component = fs.readFileSync(sourcePath, 'utf8')
  const match = component.match(/<script setup>\s*([\s\S]*?)\s*<\/script>/)
  assert.ok(match, 'ProgressBars.vue should expose its setup script')
  const script = match[1]
    .replace(/^import \{ ref, onMounted, onUnmounted \} from 'vue'\s*$/m, '')
    .replace(/^import Obelisk from '@\/obelisk\.js'\s*$/m, '')
  assert.ok(!/^import /m.test(script), 'setup imports need explicit test bindings')

  const mounted = []
  const unmounted = []
  const listeners = new Map()
  const removedListeners = []
  const emitted = []
  const intervals = []
  const clearedIntervals = []
  let now = 1000
  const setup = new Function(
    'ref', 'onMounted', 'onUnmounted', 'Obelisk', 'setInterval', 'clearInterval', 'Date',
    `${script}
    return { progressBars, addProgress, updateProgress, complete, cancel, handleCancel, formatTime }`,
  )
  const app = setup(
    (value) => ({ value }),
    (callback) => mounted.push(callback),
    (callback) => unmounted.push(callback),
    {
      on: (eventName, callback) => listeners.set(eventName, callback),
      off: (eventName, callback) => removedListeners.push({ eventName, callback }),
      emit: (eventName, payload) => emitted.push({ eventName, payload }),
    },
    (callback, delay) => { const id = intervals.length + 1; intervals.push({ id, callback, delay }); return id },
    (id) => clearedIntervals.push(id),
    { now: () => now },
  )
  return {
    app, mounted, unmounted, listeners, removedListeners, emitted, intervals, clearedIntervals,
    setNow: (value) => { now = value },
  }
}

test('progress updates remaining time and reports completion at the deadline', () => {
  const { app, mounted, listeners, emitted, setNow } = loadSetup()
  mounted[0]()
  const progress = { id: 'p1', label: 'Repairing', duration: 1000, canCancel: true }
  listeners.get('core:client:progress-start')(progress)
  assert.equal(progress.percent, 0)
  assert.equal(progress.remaining, 1000)

  setNow(1500)
  app.updateProgress()
  assert.equal(progress.percent, 50)
  assert.equal(progress.remaining, 500)

  setNow(2000)
  app.updateProgress()
  assert.deepEqual(app.progressBars.value, [])
  assert.deepEqual(emitted, [{
    eventName: 'core:client:progress-completed',
    payload: { progressId: 'p1' },
  }])
})

test('user cancel emits a cancel event while server cancel removes silently', () => {
  const { app, mounted, listeners, emitted } = loadSetup()
  mounted[0]()
  listeners.get('core:client:progress-start')({ id: 'p2', duration: 2000 })
  app.cancel('p2')
  assert.deepEqual(emitted, [{
    eventName: 'core:client:progress-userCancel',
    payload: { progressId: 'p2' },
  }])

  listeners.get('core:client:progress-start')({ id: 'p3', duration: 2000 })
  listeners.get('core:client:progress-cancel')('p3')
  assert.deepEqual(app.progressBars.value, [])
  assert.equal(emitted.length, 1)
})

test('mount registers the event listeners and tick; unmount unregisters and clears it', () => {
  const { mounted, unmounted, listeners, removedListeners, intervals, clearedIntervals, app } = loadSetup()
  mounted[0]()
  assert.equal(intervals[0].delay, 100)
  assert.equal(typeof listeners.get('core:client:progress-start'), 'function')
  assert.equal(typeof listeners.get('core:client:progress-complete'), 'function')
  assert.equal(typeof listeners.get('core:client:progress-cancel'), 'function')
  assert.equal(app.formatTime(1001), '2s')

  unmounted[0]()
  assert.equal(removedListeners.length, 3)
  assert.deepEqual(clearedIntervals, [intervals[0].id])
})
