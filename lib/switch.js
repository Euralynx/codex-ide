'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');

// Disabling a running extension leaves it loaded until Restart Extensions.
// VS Code exposes no reason for deactivate(), which also runs on normal exit.
function watchSwitch(context, sync, report) {
  const {DatabaseSync} = require('node:sqlite');
  const id = context.extension.id.toLowerCase();
  const storage = path.dirname(context.globalStorageUri.fsPath);
  const database = path.join(storage, 'state.vscdb');
  const profile = path.dirname(storage);
  const registry = path.join(path.basename(path.dirname(profile)) === 'profiles'
    ? profile : path.dirname(context.extensionPath), 'extensions.json');

  function installed() {
    const entries = JSON.parse(fs.readFileSync(registry, 'utf8'));
    if (!Array.isArray(entries)) throw Error('Invalid VS Code extension list.');
    return entries.some(entry => entry.identifier.id.toLowerCase() === id);
  }
  const trackRemoval = fs.existsSync(registry) && installed();

  function enabled() {
    if (trackRemoval && !installed()) return false;
    const db = new DatabaseSync(database, {readOnly:true});
    try {
      // Read only the global disable list for the current profile.
      const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?')
        .get('extensionsIdentifiers/disabled');
      const disabled = row ? JSON.parse(row.value) : [];
      return !disabled.some(entry => entry.id.toLowerCase() === id);
    } finally {
      db.close();
    }
  }

  let timer, stopped = false, lastState;
  const watchers = [];
  function refresh(force = false, retries = 3) {
    clearTimeout(timer);
    timer = undefined;
    let state;
    try {
      state = enabled();
      if (!force && state === lastState) return;
      sync(state);
      lastState = state;
    } catch (error) {
      if (retries && !stopped) timer = setTimeout(() => refresh(force, retries - 1), 200);
      else {
        // Don't repeat a failed patch on every unrelated storage write.
        lastState = state;
        report(error);
      }
    }
  }
  function watch(file) {
    const name = path.basename(file);
    const watcher = fs.watch(path.dirname(file), {persistent:false}, (_, changed) => {
      if (stopped || (changed && changed !== name && changed !== name + '-wal')) return;
      timer ??= setTimeout(refresh, 80);
    });
    watcher.on('error', report);
    watchers.push(watcher);
  }
  function dispose() {
    stopped = true;
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  }
  context.subscriptions.push({dispose});
  watch(database);
  if (trackRemoval) watch(registry);
  refresh();
  return {
    refresh: () => refresh(true),
    async stop() {
      dispose();
      // A quick click on Restart Extensions can beat VS Code's storage flush.
      await delay(450);
      refresh(false, 0);
    }
  };
}

module.exports = {watchSwitch};
