// Find the tools and check Meteor Storm with Asm198x. Nothing here needs VS Code.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')

const SOURCES = ['meteor-storm.asm', 'screen.asm', 'assets.inc']
const ASSETS = ['meteor-storm.scr']
const PROGRAMS = ['screen.asm', 'meteor-storm.asm']
// The same as meteor.py, so that a clean check means that the build will assemble.
const FLAGS = ['--dialect', 'pasmonext', '--cpu', 'z80', '--no-save', '--tap', '--message-format=json']

/** The program to run: the configured one, or else the first on PATH. */
function findTool (name, configured, setting, env = process.env) {
  const isProgram = file => {
    try {
      fs.accessSync(file, fs.constants.X_OK)
      return fs.statSync(file).isFile()
    } catch { return false }
  }
  if (configured) {
    if (!path.isAbsolute(configured)) throw new Error(`${setting} must be an absolute path.`)
    if (!isProgram(configured)) throw new Error(`${setting} is not a program: ${configured}`)
    return configured
  }
  const file = process.platform === 'win32' ? name + '.exe' : name
  // A relative entry could name a program in the project.
  const found = (env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute)
    .map(folder => path.join(folder, file)).find(isProgram)
  if (!found) throw new Error(`${name} is not on PATH. Install it, or set ${setting}.`)
  return found
}

function run (exe, args, cwd) {
  return new Promise((resolve, reject) => {
    const options = { cwd, timeout: 60000, maxBuffer: 64 * 1024 * 1024 }
    execFile(exe, args, options, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(error)
      else resolve({ failed: Boolean(error), stdout, stderr })
    })
  })
}

/**
 * Assemble a copy of the game, and return what is wrong with it as
 * `{ file, line, column, code, severity, message }`, counted from 1. `text(name)`
 * gives an editor's unsaved text, or undefined to use the file in `folder`.
 */
async function check (exe, folder, text = () => undefined) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studio198x-'))
  try {
    for (const name of [...SOURCES, ...ASSETS]) {
      const unsaved = text(name)
      if (unsaved !== undefined) fs.writeFileSync(path.join(work, name), unsaved)
      else if (fs.existsSync(path.join(folder, name))) {
        fs.copyFileSync(path.join(folder, name), path.join(work, name))
      }
    }
    const problems = []
    for (const program of PROGRAMS) {
      const { failed, stdout, stderr } = await run(exe, [...FLAGS, program, '-o', 'out.tap'], work)
      let found
      try { found = JSON.parse(stdout) } catch {}
      if (!failed && found?.bytes) continue
      if (!failed || !Array.isArray(found) || !found.length) {
        throw new Error(`Asm198x gave an answer that Studio198x cannot read. ${stderr.trim()}`.trim())
      }
      for (const { span, code, severity, message } of found) {
        const file = span?.path ? path.basename(span.path) : program
        problems.push({
          file: SOURCES.includes(file) ? file : program,
          line: span?.line || 1, column: span?.col || 1,
          code, severity, message
        })
      }
    }
    return problems
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

module.exports = { ASSETS, SOURCES, findTool, check }
