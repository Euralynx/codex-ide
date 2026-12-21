'use strict';
const vscode = require('vscode');
const path = require('node:path');
const patcher = require('./lib/patcher');
const { setTimeout: delay } = require('node:timers/promises');

function activate(context) {
  const { commands, window } = vscode;
  let queue = Promise.resolve();
  const register = (id, action) => context.subscriptions.push(commands.registerCommand(id, (...args) => {
    queue = queue.then(() => action(...args)).catch(error => {
      void window.showErrorMessage('Codex IDE — ' + error.message);
    });
    return queue;
  }));
  function codex() {
    const ext = vscode.extensions.getExtension('openai.chatgpt');
    if (!ext) throw Error('Install and enable the Codex extension first.');
    return ext;
  }
  async function add(fresh, clicked, selection) {
    const list = Array.isArray(selection) && selection.length ? selection : [clicked];
    if (list.some(uri => uri?.scheme !== 'file')) throw Error('Select local files or directories.');
    const unique = new Map(list.map(uri => [uri.toString(), uri]));
    await codex().activate();
    if (fresh) {
      await commands.executeCommand('chatgpt.openSidebar');
      await delay(1400);
      await commands.executeCommand('chatgpt.newChat');
      await delay(500);
    }
    for (const uri of unique.values()) await commands.executeCommand('chatgpt.addFileToThread', uri);
  }
  register('codexExplorerMenu.addFileToChat', add.bind(null, false));
  register('codexExplorerMenu.addDirectoryToChat', add.bind(null, false));
  register('codexExplorerMenu.addDirectoryToNewChat', add.bind(null, true));

  for (const action of ['status', 'enable', 'restore']) {
    register('codexIde.' + action, async () => {
      if (process.platform !== 'win32' || process.arch !== 'x64' || vscode.env.remoteName)
        throw Error('The UI patches require local Cursor on Windows x64.');
      const roots = {cursor: vscode.env.appRoot, codex: codex().extensionPath};
      const folder = path.join(context.globalStorageUri.fsPath, 'originals');
      const entries = patcher.inspect(roots, folder);
      const details = entries.map(i => i.state + '   ' + path.basename(i.file)).join('\n');
      if (action === 'status') {
        await window.showInformationMessage('Codex IDE', {modal:true, detail: details});
        return;
      }
      const enable = action === 'enable';
      const label = enable ? 'Enable' : 'Restore';
      const prompt = enable
        ? 'Back up and modify the installed Cursor workbench, its checksum entry and four Codex UI files?'
        : 'Restore the Cursor and Codex files from verified local backups?';
      if (await window.showWarningMessage(prompt, {modal:true, detail: details}, label) !== label) return;
      const count = patcher.apply(roots, folder, action);
      void window.showInformationMessage(count
        ? 'Updated ' + count + ' files. Fully quit and reopen Cursor.'
        : 'No changes needed.');
    });
  }
}
module.exports = {activate};
