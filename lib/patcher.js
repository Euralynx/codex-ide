'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const spec = require('../patches/manifest.json');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const read = file => fs.readFileSync(file);
const json = file => JSON.parse(read(file).toString('utf8').replace(/^\uFEFF/, ''));

function transform(row, data) {
  if (sha(data) !== row.original) throw Error('Unexpected input: ' + row.file);
  let limit = data.length;
  for (const edit of row.edits) {
    if (edit.offset < 0 || edit.offset + edit.remove > limit) throw Error('Invalid range');
    const content = edit.source
      ? read(path.join(__dirname, '..', 'patches', edit.source))
      : Buffer.from(edit.text);
    data = Buffer.concat([data.subarray(0, edit.offset), content,
      Buffer.from(edit.suffix || ''), data.subarray(edit.offset + edit.remove)]);
    limit = edit.offset;
  }
  if (sha(data) !== row.applied) throw Error('Invalid patch output: ' + row.file);
  return data;
}

function product(data) {
  const encode = digest => Buffer.from(digest, 'hex').toString('base64').replace(/=+$/, '');
  const wb = spec.files[0];
  const before = encode(wb.original);
  const after = encode(wb.applied);
  const input = data.toString('utf8');
  if (sha(data) !== spec.product.original || input.split(before).length !== 2)
    throw Error('Unknown Cursor product manifest');
  const result = Buffer.from(input.replace(before, after));
  if (sha(result) !== spec.product.applied) throw Error('Product manifest mismatch');
  return result;
}

function inspect(roots, backupDir) {
  const cursor = json(path.join(roots.cursor, 'package.json'));
  const codex = json(path.join(roots.codex, 'package.json'));
  if (cursor.name !== 'Cursor' || cursor.version !== spec.cursor ||
      codex.publisher !== 'openai' || codex.name !== 'chatgpt' || codex.version !== spec.codex)
    throw Error('Supported builds: Cursor ' + spec.cursor + ' and Codex ' + spec.codex);
  const rows = [...spec.files, { ...spec.product, scope: 'cursor', file: 'product.json' }];
  return rows.map(row => {
    const base = fs.realpathSync(roots[row.scope]);
    const file = path.join(base, row.file);
    if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file)
      throw Error('Unexpected file or link: ' + row.file);
    const hash = sha(read(file));
    const state = hash === row.original ? 'original' : hash === row.applied ? 'applied' : 'unknown';
    const backup = path.join(backupDir, row.original + '.bak');
    return { row, file, state, backup, hash };
  });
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
  const rows = inspect(roots, backupDir);
  const bad = rows.filter(item => item.state === 'unknown');
  if (bad.length) throw Error('Unrecognized files: ' + bad.map(i => i.row.file).join(', '));
  const wanted = mode === 'enable' ? 'applied' : 'original';
  const changes = rows.filter(i => i.state !== wanted).map(item => {
    const { file, backup, hash, row } = item;
    const before = read(file);
    if (sha(before) !== hash) throw Error('Source changed: ' + row.file);
    let after;
    if (mode === 'restore') {
      if (!fs.existsSync(backup)) throw Error('Original backup unavailable for ' + row.file);
      after = read(backup);
    } else {
      after = row.edits ? transform(row, before) : product(before);
    }
    if (sha(after) !== row[wanted]) throw Error('Verification failed: ' + row.file);
    return { ...item, before, after };
  });
  if (!changes.length) return 0;
  if (mode === 'enable') {
    fs.mkdirSync(backupDir, {recursive: true});
    for (const item of changes) {
      if (!fs.existsSync(item.backup)) fs.writeFileSync(item.backup, item.before, {flag:'wx'});
      if (sha(read(item.backup)) !== item.row.original) throw Error('Backup verification failed');
    }
  }
  const written = [];
  try {
    for (const item of changes) {
      replace(item.file, item.hash, item.after);
      written.push(item);
      if (sha(read(item.file)) !== item.row[wanted]) throw Error('Write verification failed');
    }
    return written.length;
  } catch (error) {
    const failed = [];
    for (const item of written.reverse()) {
      try { replace(item.file, item.row[wanted], item.before); }
      catch { failed.push(item.file); }
    }
    if (failed.length) throw Error(error.message + ' | Manual recovery required: ' + failed.join(', '));
    throw error;
  }
}
module.exports = {inspect, apply};
