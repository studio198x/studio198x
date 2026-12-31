// Run with npm test. It needs what check.test.js needs, and build198x and python3
// on PATH. The emulator here is a stand-in, as the real one needs a ROM.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { findTool } = require('../check')
const { Game, build, identify, isCurrent, debugSettings } = require('../run')

const game = path.join(process.env.CODE_SAMPLES_PATH ?? path.join(__dirname, '../../code-samples'),
  'sinclair-zx-spectrum/assembly/meteor-storm/checkpoints/loading-screen')
const tools = () => ({
  asm198x: findTool('asm198x', process.env.ASM198X, 'ASM198X'),
  build198x: findTool('build198x', process.env.BUILD198X, 'BUILD198X'),
  python: findTool('python3', process.env.PYTHON3, 'PYTHON3')
})
const source = fs.readFileSync(path.join(game, 'meteor-storm.asm'), 'utf8')
const wider = name => name === 'meteor-storm.asm' ? source.replace(' cp 154', ' cp 155') : undefined
const temporary = t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'studio198x test '))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  return folder
}
const make = (output, more) => build({ tools: tools(), folder: game, output, ...more })
/** A program that stands in for the emulator, and notes how it was started. */
const stand = (t, body) => {
  const file = path.join(temporary(t), 'emulator')
  fs.writeFileSync(file, `#!${process.execPath}\n${body}\n`, { mode: 0o755 })
  return file
}
const waiting = 'console.log("ready"); setInterval(() => {}, 1000)'

test('a build is identified by its sources and its tape', async t => {
  const output = temporary(t)
  const first = (await make(output)).build
  const second = (await make(output, { text: wider })).build
  assert.equal(first.id, '31420966')
  assert.notEqual(second.id, first.id)
  assert(isCurrent(first, identify(game)) && !isCurrent(first, identify(game, wider)))
  assert(isCurrent(second, identify(game, wider)) && !isCurrent(second, identify(game)))
  assert.equal(fs.readFileSync(path.join(game, 'meteor-storm.asm'), 'utf8'), source)
})

test('a mistake makes no build and keeps the last one', async t => {
  const output = temporary(t)
  const { build: good } = await make(output)
  const broken = name => name === 'meteor-storm.asm' ? source.replace(' cp 154', ' cp nowhere') : undefined
  const { problems, build: none } = await make(output, { text: broken })
  assert.equal(none, undefined)
  assert.match(problems[0].message, /nowhere/)
  assert.deepEqual(fs.readdirSync(output), [path.basename(good.folder)])
})

test('a cancelled build leaves nothing', async t => {
  const output = temporary(t)
  for (const wait of [0, 40, 80, 120, 160]) {
    const cancel = new AbortController()
    const result = make(output, { signal: cancel.signal })
    setTimeout(() => cancel.abort(), wait)
    const { build: made } = await result
    if (made) fs.rmSync(made.folder, { recursive: true })
    assert.deepEqual(fs.readdirSync(output), [], `after ${wait} ms`)
  }
})

test('a file that cannot be edited is refused', async t => {
  const text = name => name === 'screen.asm' ? '; mine\n' + fs.readFileSync(path.join(game, name), 'utf8') : undefined
  await assert.rejects(make(temporary(t), { text }), /screen\.asm differs/)
})

test('the emulator gets the build, and stops when asked', async t => {
  const { build: made } = await make(temporary(t))
  const ready = stand(t, 'console.log(JSON.stringify(process.argv.slice(2)));' + waiting)
  for (const [fromTape, how] of [
    [false, ['--snapshot', made.snapshot]],
    [true, ['--tape', made.tape, '--autoload-tape', '--turbo-tape']]
  ]) {
    let shown = ''
    let report = 'not called'
    let seen
    const isReady = new Promise(resolve => { seen = resolve })
    const running = new Game(ready, made, {
      rom: '/my roms/48.rom',
      fromTape,
      log: text => { shown += text; if (text.includes('ready')) seen() },
      onExit: (_, message) => { report = message }
    })
    await isReady
    assert(shown.includes(JSON.stringify(['--machine', 'spectrum_issue3_48k', '--rom', '/my roms/48.rom', ...how])))
    assert(running.isRunning)
    await running.stop()
    assert(!running.isRunning)
    assert.equal(report, undefined)
    assert.throws(() => process.kill(running.child.pid, 0))
  }
})

test('an emulator that will not stop is forced to', async t => {
  const { build: made } = await make(temporary(t))
  let seen
  const isReady = new Promise(resolve => { seen = resolve })
  const running = new Game(stand(t, 'process.on("SIGTERM", () => {});' + waiting), made, { log: text => { if (text.includes('ready')) seen() } })
  await isReady
  await running.stop()
  assert.throws(() => process.kill(running.child.pid, 0))
})

test('a failure to start says why', async t => {
  const { build: made } = await make(temporary(t))
  const reason = emulator => new Promise(resolve => new Game(emulator, made, { onExit: (_, message) => resolve(message) }))
  assert.equal(await reason(stand(t, 'console.error("error: no ROM"); process.exitCode = 1')), 'error: no ROM')
  assert.match(await reason('/nowhere/emulator'), /ENOENT/)
  assert.equal(await reason(stand(t, '')), undefined)
})

test('a build that has changed since it was made is not run', async t => {
  for (const file of ['tape', 'snapshot', 'symbols']) {
    const { build: made } = await make(temporary(t))
    fs.appendFileSync(made[file], 'x')
    assert.throws(() => new Game('/nowhere/emulator', made), /changed after it was built/)
  }
})

test('the debugger gets one build, and the moves that were asked for', async t => {
  const { build: made } = await make(temporary(t))
  const settings = debugSettings(made, { emulator: '/emulator', sourceRoot: '/game', steer: 'p18' })
  assert.deepEqual([settings.snapshot, settings.symbols], [made.snapshot, made.symbols])
  assert.deepEqual(settings.play, [{ wait: 60 }, { key: 'Space', frames: 6 }, { key: 'P', frames: 18 }])
  assert(!('rom' in settings))
  assert.equal(debugSettings(made, { rom: '/48.rom' }).rom, '/48.rom')
  assert.equal(debugSettings(made, {}).play.length, 2)
  for (const steer of ['Q18', 'P0', 'P', '18']) assert.throws(() => debugSettings(made, { steer }), /such as P18/)
  fs.appendFileSync(made.symbols, 'x')
  assert.throws(() => debugSettings(made, {}), /changed after it was built/)
})
