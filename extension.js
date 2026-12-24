'use strict';
const vscode = require('vscode');
const path = require('node:path');
const {watchSwitch} = require('./lib/switch');
const patcher = require('./lib/patcher');

let monitor;
function activate(context) {
  const { commands, window } = vscode;
  let queue = Promise.resolve();
  function enqueue(action) {
    queue = queue.then(action).catch(error => {
      void window.showErrorMessage('Codex IDE — ' + error.message);
    });
    return queue;
  }
  function register(id, action) {
    context.subscriptions.push(commands.registerCommand(id, (...args) => enqueue(() => action(...args))));
  }
  function codex() {
    const ext = vscode.extensions.getExtension('openai.chatgpt');
    if (!ext) throw Error('Install and enable the Codex extension first.');
    return ext;
  }
  async function add(clicked, selection) {
    const list = Array.isArray(selection) && selection.length ? selection : [clicked];
    if (list.some(uri => uri?.scheme !== 'file')) throw Error('Select local files or directories.');
    const unique = new Map(list.map(uri => [uri.toString(), uri]));
    await codex().activate();
    for (const uri of unique.values()) await commands.executeCommand('chatgpt.addFileToThread', uri);
  }
  register('codexExplorerMenu.addFileToChat', add);
  register('codexExplorerMenu.addFolderToChat', add);
  register('codexExplorerMenu.addSelectionToChat', async () => {
    const editor = window.activeTextEditor;
    if (!editor || editor.document.uri.scheme !== 'file' || editor.selection.isEmpty) return;
    const {selection} = editor;
    await codex().activate();
    // Codex reads the active selection when the command runs.
    if (window.activeTextEditor !== editor || !editor.selection.isEqual(selection)) return;
    await commands.executeCommand('chatgpt.addToThread');
  });

  if (process.platform !== 'win32' || vscode.env.remoteName || !vscode.workspace.isTrusted) return;
  require('./lib/shell-review').registerShellReview(vscode, context);
  const backupDir = path.join(context.globalStorageUri.fsPath, 'originals');
  let patchedPath;
  function sync(enabled) {
    const current = vscode.extensions.getExtension('openai.chatgpt')?.extensionPath;
    const target = enabled ? current : patchedPath;
    if (!target || (enabled && target === patchedPath)) return;
    const roots = {app:vscode.env.appRoot, codex:target};
    const count = patcher.apply(roots, backupDir, enabled ? 'enable' : 'restore');
    lastError = undefined;
    patchedPath = enabled ? target : undefined;
    if (count) {
      const message = enabled ? 'UI tweaks enabled.' : 'Original files restored.';
      void window.showInformationMessage('Codex IDE — ' + message + ' Fully quit and reopen VS Code.');
    }
  }
  let lastError;
  function report(error) {
    if (lastError !== error.message) void window.showErrorMessage('Codex IDE — ' + error.message);
    lastError = error.message;
  }
  try {
    monitor = watchSwitch(context, sync, report);
    context.subscriptions.push(vscode.extensions.onDidChange(() => monitor.refresh()));
  } catch (error) {
    report(error);
  }
}

function deactivate() {
  return monitor?.stop();
}
module.exports = {activate, deactivate};
