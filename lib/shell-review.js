'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const run = promisify(execFile);
const maxFiles = 400, maxBytes = 1_000_000, totalBytes = 8_000_000;
const key = name => path.resolve(name).toLowerCase();
const skip = /^(?:\.git|\.svn|\.hg|\.venv|venv|node_modules|vendor|target|dist|build|coverage|__pycache__|\.cache|\.next|\.tox|\.ssh|\.aws|\.gnupg|\.env(?:\..*)?|\.npmrc|\.netrc|id_(?:rsa|ed25519)|.*\.(?:pem|pfx|key|p12|log|tmp|bak))$/i;
function allowed(name) {
  return name && !path.isAbsolute(name) &&
    name.split(/[\\/]/).every(p => p && p !== '.' && p !== '..' && !/[:\x00-\x1f]/.test(p) && !skip.test(p));
}
function text(bytes) {
  if (bytes.length > maxBytes || bytes.includes(0)) return;
  try { return new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes); }
  catch { return; }
}

async function git(root, ...args) {
  const {stdout} = await run('git', ['--no-optional-locks', '--literal-pathspecs',
    '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=NUL', ...args],
    {cwd:root, encoding:'buffer', windowsHide:true, timeout:3000, maxBuffer:maxBytes});
  return stdout;
}

// A failed Git read must not turn ignored or unreadable files into creations.
async function repository(root) {
  try {
    const dir = (await git(root, 'rev-parse', '--show-toplevel')).toString().trimEnd();
    return path.resolve(dir);
  } catch (error) {
    if (error.code === 'ENOENT' || /not a git repository/i.test(String(error.stderr))) return null;
    throw error;
  }
}

async function list(root, repo) {
  const paths = [];
  let head;
  if (repo) {
    try { head = (await git(repo, 'rev-parse', '--verify', '-q', 'HEAD')).toString().trim(); }
    catch (error) { if (error.code !== 1) throw error; head = ''; }
    const status = await git(repo, 'status', '--porcelain=v1', '-z', '-uall', '--no-renames',
      '--ignore-submodules=all', '--', root);
    for (const entry of new TextDecoder('utf-8', {fatal:true}).decode(status).split('\0')) {
      if (!entry) continue;
      const relative = path.relative(root, path.join(repo, entry.slice(3)));
      if (allowed(relative)) paths.push(relative);
    }
  } else {
    // No repository: bound both the traversal and the retained text.
    let remaining = 2000;
    async function visit(folder) {
      for (const d of await fs.readdir(path.join(root, folder), {withFileTypes:true})) {
        if (--remaining < 0) throw Error('Directory scan limit');
        const name = path.join(folder, d.name);
        if (!allowed(name) || d.isSymbolicLink()) continue;
        if (d.isDirectory()) await visit(name);
        else if (d.isFile()) paths.push(name);
        if (paths.length > maxFiles) throw Error('File limit');
      }
    }
    await visit('');
  }
  if (paths.length > maxFiles) throw Error('File limit');
  return {paths, head};
}

async function read(root, relative) {
  const name = path.join(root, relative);
  try {
    const stat = await fs.lstat(name);
    if (!stat.isFile() || stat.size > maxBytes || key(await fs.realpath(name)) !== key(name)) return;
    const data = text(await fs.readFile(name));
    if (data !== undefined) return {data, mtime:stat.mtimeMs};
  } catch (error) {
    if (error.code === 'ENOENT') return {data:null};
    throw error;
  }
}

async function snapshot(root, repo) {
  const {paths, head} = await list(root, repo);
  const files = new Map();
  let size = 0;
  for (let i = 0; i < paths.length; i += 12) {
    const batch = paths.slice(i, i+12);
    const values = await Promise.all(batch.map(name => read(root, name)));
    for (const [index, name] of batch.entries()) {
      size += Buffer.byteLength(values[index]?.data ?? '');
      if (size > totalBytes) throw Error('Snapshot limit');
      // Keep an explicit unknown for binary, oversized and linked files.
      files.set(name, values[index]);
    }
  }
  return {head, files};
}

// Only consult HEAD for files that were clean at the start of the turn.
async function original(repo, head, file) {
  if (!repo || !head) return null;
  const name = path.relative(repo, file).replaceAll('\\', '/');
  const entry = (await git(repo, 'ls-tree', '-z', head, '--', name)).toString();
  if (!entry) return null;
  const blob = /^100(?:644|755) blob ([0-9a-f]+)\t/.exec(entry);
  if (!blob) return;
  const attrs = (await git(repo, 'check-attr', '-z', 'filter', 'working-tree-encoding', 'ident', '--', name))
    .toString().split('\0');
  if (attrs.some((v, i) => i%3 === 2 && v !== 'unspecified' && v !== 'unset')) return;
  return text(await git(repo, 'cat-file', 'blob', blob[1]));
}

async function changes(state) {
  const {root, ignored, deleted, windows} = state;
  const baseline = await state.before;
  if (!baseline || !windows.length || state.cancelled) return [];
  const {repo, before} = baseline;
  const after = await snapshot(root, repo);
  if (before.head !== after.head) return [];
  const result = [];
  let size = 0;
  const deadline = Date.now() + 5000;
  for (const name of new Set([...before.files.keys(), ...after.files.keys()])) {
    const file = path.join(root, name), id = key(file);
    if (state.cancelled || Date.now() > deadline) break;
    if (ignored.has(id)) continue;
    // A known unreadable path must not become an apparent addition/deletion.
    if (before.files.has(name) && !before.files.get(name)) continue;
    const now = after.files.has(name) ? after.files.get(name) : await read(root, name);
    if (!now) continue;
    // Absent files have no mtime. Require a matching workspace deletion event.
    const stamp = now.data === null ? deleted.get(id) : now.mtime;
    const delay = now.data === null ? 500 : 50;
    if (!windows.some(([start,end]) => stamp >= start - 50 && stamp <= end + delay)) continue;
    const old = before.files.has(name) ? before.files.get(name)?.data :
      await original(repo, before.head, file).catch(() => undefined);
    if (old === undefined || old === now.data || ignored.has(id)) continue;
    size += Buffer.byteLength(old ?? '') + Buffer.byteLength(now.data ?? '');
    if (size > totalBytes) break;
    result.push({path:file, before:old, after:now.data});
  }
  return result;
}

function registerShellReview(vscode, context) {
  const {workspace, commands} = vscode;
  const turns = new Map();
  function cancel(id) {
    const state = turns.get(id);
    if (!state) return;
    state.cancelled = true;
    clearTimeout(state.timer);
    turns.delete(id);
  }
  function ignore(uri) {
    if (uri.scheme === 'file') for (const state of turns.values()) state.ignored.add(key(uri.fsPath));
  }
  function diskEvent(uri, deleted) {
    if (!turns.size || uri.scheme !== 'file') return;
    const id = key(uri.fsPath), now = Date.now();
    for (const state of turns.values()) {
      if (!id.startsWith(key(state.root) + path.sep) || state.cancelled) continue;
      if (state.deleted.size + state.ignored.size + state.pendingEvents.length > 2 * maxFiles) { state.cancelled = true; continue; }
      if (deleted) state.deleted.set(id, now);
      // The watcher can beat the command notification to the extension host.
      // Recheck these events once all command timestamps are available.
      if (!state.active.size && now > (state.windows.at(-1)?.[1] ?? 0) + 500)
        state.pendingEvents.push([id, now]);
    }
  }
  const watcher = workspace.createFileSystemWatcher('**/*');
  context.subscriptions.push(watcher,
    watcher.onDidDelete(uri => diskEvent(uri, true)),
    watcher.onDidCreate(uri => diskEvent(uri, false)),
    watcher.onDidChange(uri => diskEvent(uri, false)),
    workspace.onDidChangeTextDocument(({document}) => {
      if (document.isDirty) ignore(document.uri);
    }),
    workspace.onWillSaveTextDocument(({document}) => ignore(document.uri)),
    workspace.onWillDeleteFiles(({files}) => files.forEach(ignore)),
    workspace.onWillRenameFiles(({files}) => {
      for (const pair of files) { ignore(pair.oldUri); ignore(pair.newUri); }
    }),
    {dispose() { for (const id of turns.keys()) cancel(id); }}
  );

  context.subscriptions.push(commands.registerCommand('_codexIDE.shellReview', async (op, id, arg, timestamp) => {
    if (!workspace.isTrusted || typeof id !== 'string' || !id) return;
    if (op === 'cancel') return cancel(id);
    if (op === 'begin') {
      if (turns.has(id) || typeof arg !== 'string' || !/^[a-z]:[\\/]/i.test(arg)) return;
      const root = path.resolve(arg);
      const folder = workspace.getWorkspaceFolder(vscode.Uri.file(root));
      if (folder?.uri.scheme !== 'file' || root === path.parse(root).root || turns.size >= 8) return;
      const state = {root, ignored:new Set(), deleted:new Map(), windows:[], active:new Map(), pendingEvents:[]};
      turns.set(id, state);
      state.timer = setTimeout(() => cancel(id), 30*60*1000);
      for (const doc of workspace.textDocuments) if (doc.isDirty) ignore(doc.uri);
      state.before = (async () => {
        if (key(await fs.realpath(root)) !== key(root)) return;
        const repo = await repository(root);
        return {repo, before:await snapshot(root, repo)};
      })().catch(() => undefined);
      return !!(await state.before);
    }
    const state = turns.get(id);
    if (!state) return;
    // Prefer Codex timestamps: webview delivery can lag a fast file write.
    const now = Date.now();
    const at = Number.isFinite(timestamp) && Math.abs(now - timestamp) < 60000 ? timestamp : now;
    if (op === 'start') {
      state.active.set(arg, at);
      // Two agents in one directory cannot reliably attribute the same writes.
      for (const other of turns.values()) {
        if (other === state || !other.active.size) continue;
        const a = key(other.root) + path.sep, b = key(state.root) + path.sep;
        if (a.startsWith(b) || b.startsWith(a)) state.cancelled = other.cancelled = true;
      }
    } else if (op === 'stop') {
      const start = state.active.get(arg);
      if (start !== undefined) state.windows.push([start, Math.max(start, at)]);
      state.active.delete(arg);
    } else if (op === 'end') {
      try {
        if (state.cancelled || !state.windows.length || state.active.size) return;
        const rows = await changes(state);
        // Preserve exclusions for editor saves and genuine between-command writes,
        // even if the same path is later rewritten by the agent.
        for (const [file, time] of state.pendingEvents) {
          if (!state.windows.some(([start,end]) => time >= start - 50 && time <= end + 500))
            state.ignored.add(file);
        }
        if (!state.cancelled) return rows.filter(row => !state.ignored.has(key(row.path)));
      } catch { /* Incomplete snapshots must never break native reviews. */ }
      finally { cancel(id); }
    }
  }));
}
module.exports = {registerShellReview, snapshot, repository, changes};
