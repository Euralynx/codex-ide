'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {workbench, locateAssets} = require('../patches');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const checksum = data => crypto.createHash('sha256').update(data).digest('base64').replace(/=+$/, '');
const key = 'vs/workbench/workbench.desktop.main.js';
const read = file => fs.readFileSync(file);
function regular(file) {
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file)
    throw Error('Unexpected file or link: ' + file);
  return read(file);
}

// The backup name links the installed bytes to the exact original they replaced.
function plan(roots, backupDir) {
  const app = fs.realpathSync(roots.app);
  const codex = fs.realpathSync(roots.codex);
  const assets = path.join(codex, 'webview', 'assets', 'async');
  if (fs.realpathSync(assets) !== assets) throw Error('Unexpected Codex asset directory.');
  const backups = fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : [];

  function inspectFile(file, patched, edit) {
    const before = regular(file);
    const hash = sha(before);
    const text = before.toString('utf8');
    if (patched(text)) {
      const names = backups.filter(name => name.startsWith(hash + '-') && /^[a-f0-9]{64}-[a-f0-9]{64}\.bak$/.test(name));
      if (!names.length) return {file, before, hash, state:'external'};
      if (names.length !== 1) throw Error('Ambiguous backup for ' + file);
      const backup = path.join(backupDir, names[0]);
      const after = regular(backup);
      if (sha(after) !== names[0].slice(65,129)) throw Error('Invalid backup for ' + file);
      return {file, before, after, hash, backup, state:'applied'};
    }
    if (!Buffer.from(text).equals(before)) throw Error('Expected UTF-8: ' + file);
    const after = Buffer.from(edit(text));
    const backup = path.join(backupDir, sha(after) + '-' + hash + '.bak');
    return {file, before, after, hash, backup, state:'original'};
  }

  const wb = inspectFile(path.join(app, 'out', key),
    text => text.includes('local-codex-file-drop-v1'),
    text => workbench(text));
  const product = inspectFile(path.join(app, 'product.json'), text => {
    const value = JSON.parse(text.replace(/^\uFEFF/, '')).checksums?.[key];
    if (value !== checksum(wb.before)) throw Error('Workbench checksum mismatch in product.json.');
    return wb.state !== 'original';
  }, text => {
    const old = checksum(wb.before);
    if (text.split(old).length !== 2) throw Error('Ambiguous workbench checksum.');
    return text.replace(old, () => checksum(wb.after));
  });
  if (wb.state !== product.state || (wb.after &&
      JSON.parse(product.after.toString().replace(/^\uFEFF/, '')).checksums[key] !== checksum(wb.after)))
    throw Error('Workbench and product.json do not match.');
  if (wb.state === 'applied') {
    const next = Buffer.from(workbench(wb.after.toString('utf8')));
    if (!next.equals(wb.before)) {
      wb.state = product.state = 'outdated';
      wb.upgrade = next;
      product.upgrade = Buffer.from(product.after.toString('utf8').replace(checksum(wb.after), () => checksum(next)));
      if (JSON.parse(product.upgrade.toString().replace(/^\uFEFF/, '')).checksums[key] !== checksum(next))
        throw Error('Cannot update the workbench checksum.');
    }
  }
  const scripts = locateAssets(assets).map(({file, marker, edit}) => {
    const row = inspectFile(file, text => text.includes(marker), edit);
    // Rebuild from the verified original so updating never layers duplicate handlers.
    if (row.state === 'applied' && (marker === 'local-codex-file-drop-v1' ||
        marker === 'data-codex-turn-fork' || marker === 'data-codex-quick-delete' ||
        marker.startsWith('codex-ide-review-') || marker.startsWith('codex-ide-history-'))) {
      const next = Buffer.from(edit(row.after.toString('utf8')));
      if (!next.equals(row.before)) {
        row.state = 'outdated';
        row.upgrade = next;
      }
    }
    return row;
  });
  const rows = [wb, product, ...scripts];
  if (new Set(rows.map(row => row.file)).size !== rows.length) throw Error('Overlapping patch targets.');
  return rows;
}

function inspect(roots, backupDir) {
  return plan(roots, backupDir).map(({file, state}) => ({file, state}));
}

function replace(file, expected, output) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, output, { flag: 'wx' });
    if (sha(read(tmp)) !== sha(output) || sha(read(file)) !== expected)
      throw Error('File changed during operation: ' + path.basename(file));
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function apply(roots, backupDir, mode) {
  if (!['enable', 'restore'].includes(mode)) throw Error('Unknown operation');
  const rows = plan(roots, backupDir);
  const changes = rows.filter(row => row.state === 'outdated' ||
    row.state === (mode === 'enable' ? 'original' : 'applied'));
  if (!changes.length) return 0;
  if (mode === 'enable') {
    fs.mkdirSync(backupDir, {recursive:true});
    for (const item of changes) {
      // Keep the original, unmodified bytes as the restore target across upgrades.
      const original = item.upgrade ? item.after : item.before;
      if (item.upgrade) {
        item.after = item.upgrade;
        item.backup = path.join(backupDir, sha(item.after) + '-' + sha(original) + '.bak');
      }
      if (!fs.existsSync(item.backup)) fs.writeFileSync(item.backup, original, {flag:'wx'});
      if (!regular(item.backup).equals(original)) throw Error('Backup verification failed.');
    }
  }
  const written = [];
  try {
    for (const item of changes) {
      replace(item.file, item.hash, item.after);
      written.push(item);
      if (!read(item.file).equals(item.after)) throw Error('Write verification failed');
    }
    return written.length;
  } catch (error) {
    const failed = [];
    for (const item of written.reverse()) {
      try { replace(item.file, sha(item.after), item.before); }
      catch { failed.push(item.file); }
    }
    if (failed.length) throw Error(error.message + ' | Manual recovery required: ' + failed.join(', '));
    throw error;
  }
}
module.exports = {inspect, apply};
