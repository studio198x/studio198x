// Run with npm test. ASM198X is an asm198x program, and CODE_SAMPLES_PATH a
// checkout of code-samples (see METEOR.md).
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { SOURCES, check, findTool } = require('../check')

const game = path.join(process.env.CODE_SAMPLES_PATH ?? path.join(__dirname, '../../code-samples'),
  'sinclair-zx-spectrum/assembly/meteor-storm/checkpoints/loading-screen')
const asm198x = () => findTool('asm198x', process.env.ASM198X, 'ASM198X')
const read = name => fs.readFileSync(path.join(game, name), 'utf8')
const edited = (name, change) => check(asm198x(), game, file => {
  if (file !== name) return undefined
  const before = read(name)
  const after = change(before)
  assert.notEqual(after, before)
  return after
})
const temporary = t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'studio198x test '))
  t.after(() => fs.rmSync(folder, { recursive: true }))
  return folder
}

test('the game assembles', async () => {
  assert.deepEqual(await check(asm198x(), game), [])
})

test('an unsaved mistake is found in the right file', async () => {
  const [undefinedLabel] = await edited('meteor-storm.asm', text => text.replace('nz,meteor_contact', 'nz,meteor_contcat'))
  assert.deepEqual({ ...undefinedLabel, column: 0 }, {
    file: 'meteor-storm.asm', line: 396, column: 0, code: 'AssemblyError', severity: 'Error',
    message: "Symbol 'meteor_contcat' is undefined"
  })
  const lines = read('assets.inc').split('\n').length
  const [include] = await edited('assets.inc', text => text + ' ld a,(\n')
  assert.equal(include.file, 'assets.inc')
  assert.equal(include.line, lines)
  const [screen] = await edited('screen.asm', text => text + '\n db nowhere\n')
  assert.equal(screen.file, 'screen.asm')
})

test('a missing include is reported where it is used', async t => {
  const folder = temporary(t)
  for (const name of [...SOURCES, 'meteor-storm.scr']) {
    if (name !== 'assets.inc') fs.copyFileSync(path.join(game, name), path.join(folder, name))
  }
  const [problem] = await check(asm198x(), folder)
  assert.equal(problem.file, 'meteor-storm.asm')
  assert.match(problem.message, /assets\.inc/)
})

test('no copies are left behind', async t => {
  const folder = temporary(t)
  const before = process.env.TMPDIR
  process.env.TMPDIR = folder
  t.after(() => { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before })
  await edited('meteor-storm.asm', text => text + ' db nowhere\n')
  await assert.rejects(check(path.join(folder, 'missing'), game))
  assert.deepEqual(fs.readdirSync(folder), [])
})

test('an answer that is not from Asm198x is an error', async () => {
  await assert.rejects(check(process.execPath, game), /cannot read/)
})

test('tools come from a setting or from PATH, and never from the project', t => {
  const folder = temporary(t)
  const tool = path.join(folder, process.platform === 'win32' ? 'tool.exe' : 'tool')
  fs.writeFileSync(tool, '', { mode: 0o755 })
  const find = (configured, PATH) => findTool('tool', configured, 'a.setting', { PATH })
  assert.equal(find(tool, ''), tool)
  assert.equal(find('', folder), tool)
  assert.throws(() => find('', ''), /not on PATH.*a\.setting/)
  assert.throws(() => find('tool', folder), /absolute/)
  assert.throws(() => find(tool + 'x', folder), /not a program/)
  const here = process.cwd()
  process.chdir(folder)
  try { assert.throws(() => find('', ['.', ''].join(path.delimiter)), /not on PATH/) } finally { process.chdir(here) }
})
