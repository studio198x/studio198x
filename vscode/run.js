// Build and run Meteor Storm. Nothing here needs VS Code.
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { ASSETS, SOURCES, check } = require('./check')

const SCRIPT = path.join(__dirname, '../meteor.py')
const TAPE = 'meteor-storm.tap'
const SNAPSHOT = 'meteor-storm.sna'
const SYMBOLS = 'meteor-storm.debug198x'
const MACHINE = 'spectrum_issue3_48k'
// Where meteor.py looks for the game in a checkout.
const GAME = 'sinclair-zx-spectrum/assembly/meteor-storm/checkpoints/loading-screen'

const digest = data => crypto.createHash('sha256').update(data).digest('hex')

/** What a build of these sources would be made from, as `{ name: hash }`. */
function identify (folder, text = () => undefined) {
  return Object.fromEntries([...SOURCES, ...ASSETS, 'loader.bas'].map(name => {
    try { return [name, digest(text(name) ?? fs.readFileSync(path.join(folder, name)))] } catch { return [name, ''] }
  }))
}

/** Read a finished build. Its files must be the ones that it says it made. */
function readBuild (folder) {
  const { inputs, outputs } = JSON.parse(fs.readFileSync(path.join(folder, 'build.json'), 'utf8'))
  const [tape, snapshot, symbols] = [TAPE, SNAPSHOT, SYMBOLS].map(name => {
    const file = path.join(folder, name)
    if (digest(fs.readFileSync(file)) !== outputs[name]) throw new Error(`${file} changed after it was built. Build again.`)
    return file
  })
  return { folder, tape, snapshot, symbols, inputs, id: outputs[TAPE].slice(0, 8) }
}

/** Whether a build was made from exactly these sources. */
const isCurrent = (build, sources) => Object.entries(build.inputs).every(([name, hash]) => sources[name] === hash)

function runScript (tools, args, signal, log) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ASM198X: tools.asm198x, BUILD198X: tools.build198x }
    const child = spawn(tools.python, [SCRIPT, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    // An interrupt lets meteor.py stop its tools and remove its unfinished work.
    const cancel = () => child.kill('SIGINT')
    signal?.addEventListener('abort', cancel, { once: true })
    child.stdout.on('data', data => { stdout += data })
    child.stderr.on('data', data => { stderr += data; log(String(data)) })
    child.on('error', reject)
    child.on('close', code => {
      signal?.removeEventListener('abort', cancel)
      if (code === 0) resolve(stdout.trim())
      else reject(new Error(stderr.trim().split('\n').at(-1) || `The build stopped with code ${code}.`))
    })
  })
}

/**
 * Build a copy of the game with meteor.py. Gives `{ problems }` if Asm198x finds
 * mistakes, `{ cancelled: true }` if `signal` is aborted, and otherwise `{ build }`.
 * Earlier builds are never touched.
 */
async function build ({ tools, folder, output, text = () => undefined, signal, log = () => {} }) {
  const samples = fs.mkdtempSync(path.join(os.tmpdir(), 'studio198x-'))
  try {
    const game = path.join(samples, GAME)
    fs.mkdirSync(game, { recursive: true })
    for (const name of [...SOURCES, ...ASSETS, 'loader.bas']) {
      const unsaved = text(name)
      if (unsaved !== undefined) fs.writeFileSync(path.join(game, name), unsaved)
      else if (fs.existsSync(path.join(folder, name))) fs.copyFileSync(path.join(folder, name), path.join(game, name))
    }
    // meteor.py says only that a tool failed, so find the mistakes first.
    const problems = await check(tools.asm198x, game)
    if (signal?.aborted) return { cancelled: true }
    if (problems.length) return { problems }
    let made
    try {
      made = await runScript(tools, [samples, output, '--edited'], signal, log)
    } catch (error) {
      if (signal?.aborted) return { cancelled: true }
      throw error
    }
    // It finished as it was cancelled, so nobody will use it.
    if (signal?.aborted) {
      fs.rmSync(made, { recursive: true, force: true })
      return { cancelled: true }
    }
    return { build: readBuild(made) }
  } finally {
    fs.rmSync(samples, { recursive: true, force: true })
  }
}

/**
 * One emulator, running one build. The game starts in memory, or loads from its
 * tape with `fromTape`.
 */
class Game {
  constructor (emulator, build, { rom, fromTape = false, extra = [], log = () => {}, onExit = () => {} } = {}) {
    readBuild(build.folder)
    this.build = build
    this.wasStopped = false
    const args = ['--machine', MACHINE, ...(rom ? ['--rom', rom] : []),
      ...(fromTape ? ['--tape', build.tape, '--autoload-tape', '--turbo-tape'] : ['--snapshot', build.snapshot]), ...extra]
    log(`> ${[emulator, ...args].map(arg => /\s/.test(arg) ? JSON.stringify(arg) : arg).join(' ')}\n`)
    let last = ''
    this.child = spawn(emulator, args, { cwd: build.folder, stdio: ['ignore', 'pipe', 'pipe'] })
    this.isRunning = true
    for (const stream of [this.child.stdout, this.child.stderr]) {
      stream.on('data', data => {
        log(String(data))
        last = String(data).trim().split('\n').at(-1) || last
      })
    }
    this.exited = new Promise(resolve => {
      const finish = message => {
        if (!this.isRunning) return
        this.isRunning = false
        onExit(this, this.wasStopped ? undefined : message)
        resolve()
      }
      this.child.on('error', error => finish(error.message))
      this.child.on('close', (code, signal) => finish(code === 0 ? undefined : last || `The emulator stopped with ${signal ?? 'code ' + code}.`))
    })
  }

  /** Close the emulator, by force if it does not go within two seconds. */
  async stop () {
    if (!this.isRunning) return
    this.wasStopped = true
    this.child.kill()
    const force = setTimeout(() => this.child.kill('SIGKILL'), 2000)
    await this.exited
    clearTimeout(force)
  }
}

/**
 * What debug198x-dap needs to debug a build. It launches the game, then holds O
 * or P for `steer`, such as P18 for 18 frames of P. These are the same moves as
 * in collision.py, so both see the same game.
 */
function debugSettings (build, { emulator, rom, sourceRoot, steer = '' }) {
  const { snapshot, symbols } = readBuild(build.folder)
  const move = /^([OP])([1-9]\d{0,2})$/i.exec(steer)
  if (steer && !move) throw new Error('Steer with O or P and a number of frames, such as P18.')
  return {
    emulator,
    machine: MACHINE,
    ...(rom ? { rom } : {}),
    snapshot,
    symbols,
    sourceRoot,
    values: ['ship_x', 'hull', 'score:word'],
    play: [{ wait: 60 }, { key: 'Space', frames: 6 }, ...(move ? [{ key: move[1].toUpperCase(), frames: Number(move[2]) }] : [])]
  }
}

module.exports = { Game, build, debugSettings, identify, isCurrent, readBuild }
