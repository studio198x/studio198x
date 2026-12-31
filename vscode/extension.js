const fs = require('node:fs')
const path = require('node:path')
const vscode = require('vscode')
const { LanguageClient, State, TransportKind } = require('vscode-languageclient/node')
const { SOURCES, findTool, check } = require('./check')

const FOLDER = 'loading-screen'
let client

const setting = name => vscode.workspace.getConfiguration('studio198x').get(name)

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
  const command = findTool('lang198x-lsp', setting('languageServerPath'), 'studio198x.languageServerPath')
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
  let edits = 0
  const clear = uri => {
    if (!isSource(uri)) return
    edits++
    problems.clear()
  }

  async function checkGame () {
    const folder = await findGame()
    const exe = findTool('asm198x', setting('assemblerPath'), 'studio198x.assemblerPath')
    const documents = new Map(vscode.workspace.textDocuments
      .filter(doc => isSource(doc.uri) && path.dirname(doc.uri.fsPath) === folder)
      .map(doc => [path.basename(doc.uri.fsPath), doc]))
    problems.clear()
    const started = ++edits
    const found = await check(exe, folder, name => documents.get(name)?.getText())
    if (edits !== started) {
      vscode.window.setStatusBarMessage('Asm198x: the source changed during the check. Run it again.', 5000)
      return
    }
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
    else vscode.window.setStatusBarMessage('Asm198x: Meteor Storm assembles.', 5000)
  }

  const reported = action => async () => {
    try { await action() } catch (error) {
      // Do not wait: the message stays until someone closes it.
      vscode.window.showErrorMessage('Studio198x: ' + error.message)
    }
  }
  context.subscriptions.push(problems,
    vscode.commands.registerCommand('studio198x.open', reported(openGame)),
    vscode.commands.registerCommand('studio198x.check', reported(checkGame)),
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
  return { serverIsRunning: () => client?.state === State.Running }
}
exports.deactivate = () => client?.stop()
