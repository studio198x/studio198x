const fs = require('node:fs')
const path = require('node:path')
const vscode = require('vscode')
const { LanguageClient, State, TransportKind } = require('vscode-languageclient/node')
const { SOURCES, findTool, check } = require('./check')
const { Game, build, debugSettings, identify, isCurrent } = require('./run')

const FOLDER = 'loading-screen'
// The same place as in METEOR.md, so that a terminal and the editor share builds.
const OUTPUT = path.join(__dirname, '../out')
let client
let game

const setting = name => vscode.workspace.getConfiguration('studio198x').get(name)
const tool = (name, key) => findTool(name, setting(key), 'studio198x.' + key)

/** The game's open files, as a function from a name to what the editor has. */
function editorText (folder) {
  const documents = new Map(vscode.workspace.textDocuments
    .filter(doc => isSource(doc.uri) && path.dirname(doc.uri.fsPath) === folder)
    .map(doc => [path.basename(doc.uri.fsPath), doc]))
  return name => documents.get(name)?.getText()
}

/** Whether this file is one of the sources of a Meteor Storm folder. */
function isSource (uri) {
  return uri.scheme === 'file' && SOURCES.includes(path.basename(uri.fsPath)) &&
    path.basename(path.dirname(uri.fsPath)) === FOLDER
}

async function findGame () {
  const active = vscode.window.activeTextEditor?.document.uri
  if (active && isSource(active)) return path.dirname(active.fsPath)
  for (const { uri } of vscode.workspace.workspaceFolders ?? []) {
    if (path.basename(uri.fsPath) === FOLDER && fs.existsSync(path.join(uri.fsPath, SOURCES[0]))) {
      return uri.fsPath
    }
  }
  const [found] = await vscode.workspace.findFiles(`**/${FOLDER}/${SOURCES[0]}`, undefined, 1)
  if (!found) throw new Error('Meteor Storm is not in this workspace. Open the code-samples folder first.')
  return path.dirname(found.fsPath)
}

async function startServer () {
  const old = client
  client = undefined
  // A server that has crashed or never started cannot be asked to stop.
  if (old) await old.dispose().catch(() => {})
  const command = tool('lang198x-lsp', 'languageServerPath')
  client = new LanguageClient('studio198x', 'Studio198x', {
    command, transport: TransportKind.stdio
  }, {
    documentSelector: SOURCES.map(name => ({ scheme: 'file', pattern: `**/${FOLDER}/${name}` })),
    initializationOptions: {
      associations: Object.fromEntries(SOURCES.map(name => [name, 'pasmonext-0.1.3']))
    }
  })
  await client.start()
}

async function openGame () {
  const folder = await findGame()
  for (const [name, viewColumn] of [['assets.inc', 2], ['meteor-storm.asm', 1]]) {
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(folder, name)), { viewColumn, preview: false })
  }
}

exports.activate = async function (context) {
  const problems = vscode.languages.createDiagnosticCollection('asm198x')
  const output = vscode.window.createOutputChannel('Studio198x')
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left)
  status.command = 'studio198x.output'
  let edits = 0
  const clear = uri => {
    if (!isSource(uri)) return
    edits++
    building?.abort()
    problems.clear()
    showStatus()
    if (debugging && !debugging.warned) {
      debugging.warned = true
      vscode.window.showWarningMessage('Studio198x: the source has changed, so the lines may not match the game that you are debugging. Build, then debug again.')
    }
  }

  async function checkGame () {
    const folder = await findGame()
    const exe = tool('asm198x', 'assemblerPath')
    problems.clear()
    const started = ++edits
    const found = await check(exe, folder, editorText(folder))
    if (edits !== started) {
      vscode.window.setStatusBarMessage('Asm198x: the source changed during the check. Run it again.', 5000)
      return
    }
    await show(folder, found)
    if (!found.length) vscode.window.setStatusBarMessage('Asm198x: Meteor Storm assembles.', 5000)
  }

  async function show (folder, found) {
    for (const file of SOURCES) {
      const here = found.filter(problem => problem.file === file)
      if (!here.length) continue
      const uri = vscode.Uri.file(path.join(folder, file))
      const doc = await vscode.workspace.openTextDocument(uri)
      problems.set(uri, here.map(({ line, column, severity, message, code }) => {
        const row = Math.min(line, doc.lineCount) - 1
        const text = doc.lineAt(row)
        const start = Math.max(column - 1, text.firstNonWhitespaceCharacterIndex)
        const range = new vscode.Range(row, Math.min(start, text.text.length), row, text.text.trimEnd().length)
        const level = severity === 'Warning' ? 'Warning' : 'Error'
        const diagnostic = new vscode.Diagnostic(doc.validateRange(range), message, vscode.DiagnosticSeverity[level])
        diagnostic.source = 'asm198x'
        diagnostic.code = code
        return diagnostic
      }))
    }
    if (found.length) await vscode.commands.executeCommand('workbench.actions.view.problems')
  }

  // The last good build stays until another one succeeds.
  let last
  let building
  let debugging
  const log = text => output.append(text)
  function showStatus () {
    const now = game?.isRunning ? game.build : last
    if (!now) return status.hide()
    const sources = identify(last.source, editorText(last.source))
    const about = [game?.isRunning ? 'running' : 'built', now.id]
    if (now !== last) about.push('(a newer build is ready)')
    else if (!isCurrent(now, sources)) about.push('(the source has changed)')
    status.text = 'Meteor Storm: ' + about.join(' ')
    status.tooltip = now.folder
    status.show()
  }

  async function buildGame () {
    building?.abort()
    const mine = building = new AbortController()
    try {
      const source = await findGame()
      const tools = {
        asm198x: tool('asm198x', 'assemblerPath'),
        build198x: tool('build198x', 'buildToolPath'),
        python: tool('python3', 'pythonPath')
      }
      const unsaved = vscode.workspace.textDocuments
        .filter(doc => doc.isDirty && isSource(doc.uri) && path.dirname(doc.uri.fsPath) === source)
        .map(doc => path.basename(doc.uri.fsPath))
      problems.clear()
      const result = await build({ tools, folder: source, output: OUTPUT, text: editorText(source), signal: mine.signal, log })
      // An edit or a newer build has overtaken this one.
      if (mine.signal.aborted) {
        if (building === mine) log('Build cancelled, because the source changed. Build again.\n')
        return
      }
      if (result.problems) {
        await show(source, result.problems)
        throw new Error('The game does not assemble, so there is no new build. See Problems.')
      }
      last = { ...result.build, source }
      log(`Built ${last.id} in ${last.folder}${unsaved.length ? `, with unsaved changes to ${unsaved.join(' and ')}` : ''}\n`)
    } finally {
      if (building === mine) building = undefined
      showStatus()
    }
  }

  async function runGame (fromTape = false) {
    if (!last) throw new Error('There is no build to run. Use Build first.')
    if (game?.isRunning) throw new Error(`Build ${game.build.id} is already running. Use Restart Game to run the last build.`)
    game = new Game(tool('emu198x-spectrum', 'emulatorPath'), last, {
      rom: setting('romPath'),
      fromTape,
      log,
      onExit: (ended, message) => {
        if (message) vscode.window.showErrorMessage('Studio198x: ' + message)
        if (ended === game) showStatus()
      }
    })
    showStatus()
  }
  /** Fill in what a debug session needs from the last build. */
  function debugConfiguration (config) {
    if (!last) throw new Error('There is no build to debug. Use Build first.')
    if (!isCurrent(last, identify(last.source, editorText(last.source)))) {
      throw new Error('The source has changed since the last build. Build, then debug.')
    }
    const settings = debugSettings(last, {
      emulator: tool('emu198x-spectrum', 'emulatorPath'),
      rom: setting('romPath'),
      sourceRoot: last.source,
      steer: config.steer
    })
    return { ...config, type: 'studio198x', request: 'launch', name: config.name || 'Meteor Storm', ...settings }
  }

  let steer = ''
  async function debugGame () {
    debugConfiguration({})
    const answer = await vscode.window.showInputBox({
      title: 'Debug Meteor Storm',
      prompt: 'Hold O or P for how many frames before the breakpoints take effect? Leave this empty not to steer.',
      placeHolder: 'P18',
      value: steer,
      validateInput: text => /^([OP][1-9]\d{0,2})?$/i.test(text) ? undefined : 'Use O or P and a number of frames, such as P18.'
    })
    if (answer === undefined) return
    steer = answer
    await vscode.debug.startDebugging(undefined, { type: 'studio198x', request: 'launch', name: 'Meteor Storm', steer }, { suppressSaveBeforeStart: true })
  }

  const stopGame = async () => { await game?.stop() }

  const reported = action => async () => {
    try { await action() } catch (error) {
      // Do not wait: the message stays until someone closes it.
      vscode.window.showErrorMessage('Studio198x: ' + error.message)
    }
  }
  context.subscriptions.push(problems, output, status,
    vscode.commands.registerCommand('studio198x.open', reported(openGame)),
    vscode.commands.registerCommand('studio198x.check', reported(checkGame)),
    vscode.commands.registerCommand('studio198x.build', reported(buildGame)),
    vscode.commands.registerCommand('studio198x.run', reported(() => runGame())),
    vscode.commands.registerCommand('studio198x.debug', reported(debugGame)),
    vscode.debug.registerDebugConfigurationProvider('studio198x', {
      // Undefined stops the launch, and VS Code says nothing, so say why.
      resolveDebugConfiguration: (_, config) => {
        try { return debugConfiguration(config) } catch (error) {
          vscode.window.showErrorMessage('Studio198x: ' + error.message)
        }
      }
    }),
    vscode.debug.registerDebugAdapterDescriptorFactory('studio198x', {
      createDebugAdapterDescriptor: () => new vscode.DebugAdapterExecutable(tool('debug198x-dap', 'debugAdapterPath'))
    }),
    vscode.debug.onDidStartDebugSession(session => {
      if (session.type === 'studio198x') debugging = { session }
    }),
    vscode.debug.onDidTerminateDebugSession(session => {
      if (debugging?.session === session) debugging = undefined
    }),
    vscode.commands.registerCommand('studio198x.runTape', reported(() => runGame(true))),
    vscode.commands.registerCommand('studio198x.restartGame', reported(async () => { await stopGame(); await runGame() })),
    vscode.commands.registerCommand('studio198x.stop', reported(stopGame)),
    vscode.commands.registerCommand('studio198x.output', () => output.show(true)),
    vscode.commands.registerCommand('studio198x.restart', reported(startServer)),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.contentChanges.length) clear(event.document.uri)
    }))
  // Saving an open file changes nothing that was checked. An outside change to one
  // arrives as an edit.
  const outside = uri => {
    if (!vscode.workspace.textDocuments.some(doc => doc.uri.toString() === uri.toString())) clear(uri)
  }
  const files = vscode.workspace.createFileSystemWatcher(`**/${FOLDER}/*`)
  context.subscriptions.push(files,
    files.onDidChange(outside), files.onDidCreate(outside), files.onDidDelete(outside))

  await reported(startServer)()
  return {
    serverIsRunning: () => client?.state === State.Running,
    lastBuild: () => last,
    runningBuild: () => game?.isRunning ? game.build : undefined,
    status: () => status.text
  }
}
exports.deactivate = () => Promise.all([client?.stop(), game?.stop()])
