// Runs inside VS Code, in CI only: it stops the lang198x-lsp that is running.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const vscode = require('vscode')

async function until (what, check) {
  const deadline = Date.now() + 20000
  do {
    if (await check()) return console.log('passed: ' + what)
    await new Promise(resolve => setTimeout(resolve, 100))
  } while (Date.now() < deadline)
  throw new Error('Timed out waiting for ' + what)
}

exports.run = async function () {
  const extension = vscode.extensions.getExtension('studio198x.studio198x')
  const studio = await extension.activate()
  const settings = () => vscode.workspace.getConfiguration('studio198x')
  const command = name => vscode.commands.executeCommand('studio198x.' + name)

  await command('open')
  const editor = name => vscode.window.visibleTextEditors.find(e => e.document.fileName.endsWith(name))
  const game = editor('meteor-storm.asm').document
  const assets = editor('assets.inc').document
  const from = (doc, source) => vscode.languages.getDiagnostics(doc.uri).filter(d => d.source === source)
  const replace = async (doc, before, after) => {
    const at = doc.getText().indexOf(before)
    assert(at >= 0, before)
    const edit = new vscode.WorkspaceEdit()
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(at), doc.positionAt(at + before.length)), after)
    assert(await vscode.workspace.applyEdit(edit))
  }
  const outline = async (doc, name) => {
    const items = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', doc.uri)
    return items?.some(item => item.name === name)
  }

  // The settings start with a server that is not there.
  assert.equal(studio.serverIsRunning(), false)
  await replace(game, 'nz,meteor_contact', 'nz,meteor_contcat')
  await command('check')
  await until('the assembler works with no server', () => from(game, 'asm198x').length === 1)
  const [mistake] = from(game, 'asm198x')
  assert.equal(mistake.range.start.line, 395)
  assert.equal(game.getText(mistake.range), 'jr nz,meteor_contcat')
  assert.match(mistake.message, /meteor_contcat/)

  await settings().update('languageServerPath', process.env.LANG198X_LSP, vscode.ConfigurationTarget.Global)
  await command('restart')
  await until('the server starts once it is found', () => studio.serverIsRunning())
  await until('the outline of the source', () => outline(game, 'meteor_contact'))
  await until('the outline of the assets', () => outline(assets, 'ship_sprites'))
  assert.deepEqual([from(game, 'lang198x'), from(assets, 'lang198x')], [[], []])
  assert.equal(from(game, 'asm198x').length, 1)

  await replace(game, 'nz,meteor_contcat', 'nz,meteor_contact')
  await until('a correction clears the assembler', () => from(game, 'asm198x').length === 0)

  await replace(assets, 'ship_sprites:', 'ship_sprites: dw nowhere')
  await command('check')
  await until('a mistake in the assets is shown there', () => from(assets, 'asm198x').length === 1)
  assert.equal(from(game, 'asm198x').length, 0)
  await replace(assets, 'ship_sprites: dw nowhere', 'ship_sprites:')
  await command('check')
  assert.equal(from(assets, 'asm198x').length, 0)

  const broken = async why => {
    await replace(game, ' cp 154', ' cp (')
    await until('an unsaved mistake ' + why, () => from(game, 'lang198x').length > 0)
    assert.equal(from(game, 'lang198x')[0].range.start.line, 380)
    await replace(game, ' cp (', ' cp 154')
    await until('its correction ' + why, () => from(game, 'lang198x').length === 0)
  }
  await broken('is shown')
  await until('hover on an instruction', async () => {
    const at = game.positionAt(game.getText().indexOf(' cp 154') + 1)
    const hits = await vscode.commands.executeCommand('vscode.executeHoverProvider', game.uri, at)
    return hits?.some(hit => hit.range && game.getText(hit.range) === 'cp')
  })

  // VS Code can start it again too fast to see that it stopped.
  const servers = () => {
    try { return execFileSync('pgrep', ['-x', 'lang198x-lsp'], { encoding: 'utf8' }).trim() } catch { return '' }
  }
  const crashed = servers()
  assert.match(crashed, /^\d+$/)
  execFileSync('kill', ['-KILL', crashed])
  await until('a new server after a crash', () => servers() && servers() !== crashed && studio.serverIsRunning())
  await broken('is shown after a crash')
  await command('restart')
  await broken('is shown after a restart')

  // The emulator is a stand-in that waits. The real one needs a ROM.
  const id = build => build?.id
  const emulators = () => {
    try { return execFileSync('pgrep', ['-f', process.env.STUDIO198X_EMULATOR], { encoding: 'utf8' }).trim().split('\n') } catch { return [] }
  }
  await command('run')
  assert.equal(studio.runningBuild(), undefined)
  await command('build')
  assert.equal(id(studio.lastBuild()), '31420966')
  await command('run')
  await until('the game runs', () => emulators().length === 1)
  assert.equal(id(studio.runningBuild()), '31420966')
  assert.match(studio.status(), /running 31420966$/)
  const [first] = emulators()
  await command('run')
  assert.deepEqual(emulators(), [first])

  await replace(game, ' cp 154', ' cp nowhere')
  await until('the status says that the source has changed', () => studio.status().endsWith('(the source has changed)'))
  await command('build')
  assert.equal(from(game, 'asm198x').length, 1)
  assert.deepEqual([id(studio.lastBuild()), id(studio.runningBuild())], ['31420966', '31420966'])
  await replace(game, ' cp nowhere', ' cp 155')

  const late = command('build')
  await replace(game, ' cp 155', ' cp 156')
  await late
  assert.equal(id(studio.lastBuild()), '31420966')
  await replace(game, ' cp 156', ' cp 155')

  await command('build')
  const changed = id(studio.lastBuild())
  assert.notEqual(changed, '31420966')
  assert.match(studio.status(), /running 31420966 \(a newer build is ready\)$/)
  assert.deepEqual(emulators(), [first])
  await command('restartGame')
  await until('a restart runs the new build', () => emulators().length === 1 && emulators()[0] !== first)
  assert.equal(id(studio.runningBuild()), changed)
  assert.match(studio.status(), new RegExp(`running ${changed}$`))
  await command('stop')
  await until('the game stops', () => emulators().length === 0 && !studio.runningBuild())
  // CI checks that closing VS Code stops this one.
  await command('run')
  await until('the game runs again', () => emulators().length === 1)

  assert(game.isDirty && assets.isDirty)
  await vscode.commands.executeCommand('workbench.action.files.revert')
  fs.writeFileSync(process.env.STUDIO198X_PASSED, vscode.version)
}
