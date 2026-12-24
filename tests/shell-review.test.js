'use strict';
// Run with node --test tests/shell-review.test.js (no VS Code process required).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const vm = require('node:vm');
const {snapshot, repository, changes, registerShellReview} = require('../lib/shell-review');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codex-review-')));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const file = name => path.join(root, name);
  const write = (name, value) => fs.writeFileSync(file(name), value);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'core.hooksPath=NUL', '-c', 'commit.gpgSign=false', '-C', root, ...args], {stdio:'pipe'});
  return {root, file, write, git};
}

async function begin(root) {
  const repo = await repository(root);
  const before = await snapshot(root, repo);
  return {root, before:{repo, before}, ignored:new Set(), deleted:new Map(), windows:[[Date.now(), Infinity]]};
}

test('non-Git: preserve edits, additions and witnessed deletions, skip unsafe candidates', async t => {
  const {root, write, file} = fixture(t);
  write('old.md', 'before');
  write('del.md', 'old\r\n');
  write('unrelated.md', 'old');
  write('user.md', 'old');
  write('binary.md', Buffer.from([0, 1, 2]));
  write('big.md', Buffer.alloc(1000001, 65));
  const state = await begin(root);
  assert.equal(state.before.repo, null);
  write('old.md', 'after');
  write('new.md', 'new');
  write('user.md', 'manual');
  state.ignored.add(file('user.md').toLowerCase());
  fs.unlinkSync(file('del.md'));
  state.deleted.set(file('del.md').toLowerCase(), Date.now());
  fs.unlinkSync(file('unrelated.md'));
  write('big.md', 'changed');
  write('binary.md', 'changed');
  write('.env.local', 'private');
  write('bad.md', Buffer.from([255, 255]));
  write('past.md', 'before command');
  fs.utimesSync(file('past.md'), 1, 1);
  const rows = await changes(state);
  assert.deepEqual(rows.map(r => [path.basename(r.path), r.before, r.after]).sort(),
    [['del.md', 'old\r\n', null], ['new.md', null, 'new'], ['old.md', 'before', 'after']]);
});

test('Git: use HEAD only for clean paths, preserve staged and untracked text, exclude ignored files', async t => {
  const {root, write, git} = fixture(t);
  git('init', '-q');
  write('clean name.md','base\n');
  write('dirty.md','base');
  write('.gitignore','ignored.md\n');
  git('add','.');
  git('commit','-qm','initial');
  write('dirty.md','staged');
  git('add','dirty.md');
  write('dirty.md','local');
  write('loose.md','previous');
  const state = await begin(root);
  assert.ok(state.before.repo);
  write('clean name.md','shell');
  write('dirty.md','cmd');
  write('loose.md','new');
  write('added.md','new');
  write('ignored.md','secret');
  const rows = await changes(state);
  assert.deepEqual(rows.map(r => [path.basename(r.path), r.before]).sort(),
    [['added.md',null], ['clean name.md','base\n'], ['dirty.md','local'], ['loose.md','previous']]);
  git('add','.');
  git('commit','-qm','moved head');
  assert.deepEqual(await changes(state), []);
});

test('host skips commands from overlapping sessions and changes from editor saves', async t => {
  const {root,write,file} = fixture(t);
  let call, save;
  const noop = () => {};
  const workspace = {isTrusted:true, textDocuments:[], getWorkspaceFolder:() => ({uri:{scheme:'file'}}),
    createFileSystemWatcher:() => ({onDidDelete:noop, onDidCreate:noop, onDidChange:noop}), onDidChangeTextDocument:noop,
    onWillSaveTextDocument:fn => { save = fn; }, onWillDeleteFiles:noop,onWillRenameFiles:noop};
  const context = {subscriptions:[]};
  registerShellReview({workspace, commands:{registerCommand:(_,fn) => {call=fn;}}, Uri:{file:name=>name}}, context);
  t.after(() => context.subscriptions.forEach(d => d?.dispose?.()));
  await call('begin','t1',root);
  await call('begin','t2',root);
  await call('start','t1','a');
  await call('start','t2','b');
  write('shared.md','new');
  await call('stop','t1','a');
  await call('stop','t2','b');
  assert.equal(await call('end','t1'), undefined);
  assert.equal(await call('end','t2'), undefined);
  assert.equal(await call('begin','t3',root), true);
  const at = Date.now() - 1200;
  await call('start','t3','c',at);
  write('fast.md','direct script write');
  fs.utimesSync(file('fast.md'), at / 1000, at / 1000);
  save({document:{uri:{fsPath:file('shared.md'),scheme:'file'}}});
  write('shared.md','manual');
  await call('stop','t3','c');
  const rows = await call('end','t3');
  assert.deepEqual(rows.map(r => path.basename(r.path)), ['fast.md']);
});

test('delayed command notifications retain early watcher events but exclude unrelated writes', async t => {
  const {root, write, file} = fixture(t);
  let call, changed, save;
  const noop = () => {};
  const workspace = {isTrusted:true, textDocuments:[], getWorkspaceFolder:() => ({uri:{scheme:'file'}}),
    createFileSystemWatcher:() => ({onDidCreate:fn => {changed=fn;}, onDidDelete:noop, onDidChange:noop}),
    onDidChangeTextDocument:noop, onWillSaveTextDocument:fn => {save=fn;},
    onWillDeleteFiles:noop, onWillRenameFiles:noop};
  const context = {subscriptions:[]};
  registerShellReview({workspace, commands:{registerCommand:(_,fn) => {call=fn;}}, Uri:{file:name=>name}}, context);
  t.after(() => context.subscriptions.forEach(d => d?.dispose?.()));
  const uri = name => ({scheme:'file', fsPath:file(name)});
  assert.equal(await call('begin','turn',root), true);
  const start = Date.now();
  let now = start - 1000;
  t.mock.method(Date, 'now', () => now);
  write('external.md','external');
  changed(uri('external.md'));
  now = start + 10;
  for (const name of ['fast.md','editor.md','external.md']) {
    write(name,'new');
    fs.utimesSync(file(name), now / 1000, now / 1000);
    changed(uri(name));
  }
  save({document:{uri:uri('editor.md')}});
  now = start + 450;
  await call('start','turn','cmd',start);
  await call('stop','turn','cmd',start + 20);
  const rows = await call('end','turn');
  assert.deepEqual(rows.map(r => path.basename(r.path)), ['fast.md']);
});

function renderer(rows, ranges, root='C:\\repo', executeCommand) {
  const source = fs.readFileSync(path.join(__dirname,'../patches/vscode-diff.js'), 'utf8')
    .replace('return observe;', 'return {observe, reviews, shellFile, inverseEdit, pending, reviewFiles, restore};');
  const api = vm.runInNewContext(source + '\ncodexInlineDiff', {
    CODEX_DIFF_LABELS:{}, console, clearTimeout(){}, setTimeout(){},
    CODEX_LINES_DIFF:{getDefault:() => ({computeDiff:() => {if (ranges) return {changes:ranges}; throw Error('unexpected multi-line diff');}})}
  });
  const view = {extension:{id:'openai.chatgpt'}};
  const calls = [], saved = new Map();
  const services = () => ({
    commands:{executeCommand:executeCommand ?? (async (_, op) => {calls.push(op); if (op === 'end') return rows;})},
    contextService:{getWorkspace:() => ({folders:[{uri:{constructor:{file:s=>s}}}]})},
    codeEditorService:{onCodeEditorAdd(){},listCodeEditors:()=>[]},
    textFileService:{files:{models:[],get(){}}},fs:{onDidFilesChange(){}},
    storageService:{onDidChangeValue:()=>()=>{},get:key=>saved.get(key),store:(key,data)=>saved.set(key,data)}
  });
  const send = (method, data={}) => api.observe(view,{type:'mcp-notification',hostId:'local',method,
    params:{threadId:'thread',turnId:'turn',...data}},services);
  send('thread/started',{thread:{id:'thread',cwd:root}});
  send('turn/started',{turn:{id:'turn'}});
  return {api, send, calls};
}

test('shell rows appear in the summary once, preserve native edits, and survive reload', async () => {
  const {api, send, calls} = renderer([
    {path:'C:\\repo\\native.md',before:'dupe',after:'dupe2'},
    {path:'C:\\repo\\script.md',before:'local',after:'shell\n'},
    {path:'C:\\repo\\new.md',before:null,after:'one\ntwo\n'},
    {path:'C:\\repo\\gone.md',before:'old\r\n',after:null},
    {path:'C:\\other\\outside.md',before:null,after:'outside'}
  ]);
  const item = {type:'commandExecution',id:'cmd'};
  send('item/started',{item});
  send('item/started',{item});
  send('item/completed',{item});
  send('turn/diff/updated',{diff:'--- a/native.md\n+++ b/native.md\n@@ -1 +1 @@\n-a\n+b\n'});
  send('turn/completed',{turn:{id:'turn'}});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls,['begin','start','stop','end']);
  api.reviews.clear();
  const review = api.restore('thread');
  const entries = api.reviewFiles(review);
  assert.equal(entries.length,4);
  assert.equal(review.files.get('c:/repo/native.md').hunks[0].expected[0],'b');
  assert.equal(review.files.get('c:/repo/new.md').created,true);
  assert.equal(review.files.get('c:/repo/gone.md').deletedEol,'\r\n');
  const block = api.pending(review.files.get('c:/repo/script.md'))[0].blocks[0];
  const edit = api.inverseEdit({getLineCount:()=>2,getEOL:()=>'\n'},block);
  assert.equal(edit.text,'local');
  assert.equal(edit.range.endLineNumber,2);
});

test('late shell results cannot replace a newer turn', async () => {
  const {api,send} = renderer([{path:'C:\\repo\\late.md',before:null,after:'late'}]);
  send('turn/completed',{turn:{id:'turn'}});
  send('turn/started',{turnId:'next',turn:{id:'next'}});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.reviews.size,0);
});

test('two separated changes keep context, restore CRLF and preserve a missing final newline', () => {
  const {api} = renderer([], [
    {original:{startLineNumber:2,endLineNumberExclusive:3},modified:{startLineNumber:2,endLineNumberExclusive:4}},
    {original:{startLineNumber:12,endLineNumberExclusive:13},modified:{startLineNumber:13,endLineNumberExclusive:14}}
  ]);
  const middle = Array.from({length:9}, (_,i) => 'line ' + i);
  const before = ['first','original',...middle,'tail'].join('\r\n');
  const after = ['first','one','two',...middle,'updated',''].join('\r\n');
  const file = api.shellFile({path:'C:/repo/a.md',before,after},'C:/repo');
  assert.equal(file.hunks.length,2);
  const lines = after.split('\r\n');
  const model = {getLineCount:()=>lines.length, getEOL:()=>'\r\n',getLineContent:n=>lines[n-1]};
  const blocks = api.pending(file).flatMap(h=>h.blocks);
  let value = after;
  for (const block of blocks.reverse()) {
    const {range,text} = api.inverseEdit(model,block);
    const offset = n => lines.slice(0,n-1).reduce((sum,line)=>sum+line.length+2,0);
    value = value.slice(0,offset(range.startLineNumber)) + text + value.slice(offset(range.endLineNumber));
  }
  assert.equal(value,before);
});

test('script edits compose across turns and undo to the original baseline', async () => {
  const rows = [{path:'C:\\repo\\a.md',before:'A\n',after:'B\n'}];
  const {api, send} = renderer(rows);
  const cmd = {type:'commandExecution',id:'cmd1'};
  send('item/started',{item:cmd});
  send('item/completed',{item:cmd});
  send('turn/completed',{turn:{id:'turn'}});
  await new Promise(resolve => setImmediate(resolve));
  rows[0].before='B\n';
  rows[0].after='C\n';
  send('turn/started',{turnId:'2',turn:{id:'2'}});
  send('item/started',{turnId:'2',item:cmd});
  send('item/completed',{turnId:'2',item:cmd});
  send('turn/completed',{turnId:'2',turn:{id:'2'}});
  await new Promise(resolve => setImmediate(resolve));
  const file = api.reviews.get('thread').files.get('c:/repo/a.md');
  assert.equal(file.hunks.length,1);
  assert.equal(file.hunks[0].blocks[0].removed[0],'A');
  assert.equal(file.hunks[0].expected[0],'C');
});

test('real shell write flows from host to the chat summary without Git', async t => {
  const {root, file, write} = fixture(t);
  write('example.md','before\n');
  let call;
  const noop = ()=>{};
  const workspace = {isTrusted:true, textDocuments:[], getWorkspaceFolder:() => ({uri:{scheme:'file'}}),
    createFileSystemWatcher:() => ({onDidDelete:noop,onDidChange:noop,onDidCreate:noop}),
    onDidChangeTextDocument:noop, onWillSaveTextDocument:noop,onWillDeleteFiles:noop,onWillRenameFiles:noop};
  const context = {subscriptions:[]};
  registerShellReview({workspace, commands:{registerCommand:(_,fn) => {call=fn;}}, Uri:{file:name=>name}}, context);
  t.after(() => context.subscriptions.forEach(d => d?.dispose?.()));
  const host = {};
  const {api, send} = renderer([], [], root, (id,op,...args) => {
    assert.equal(id,'_codexIDE.shellReview');
    return host[op] = call(op,...args);
  });
  assert.equal(await host.begin, true);
  const item = {type:'commandExecution',id:'one'};
  send('item/started',{item, startedAtMs:Date.now()});
  execFileSync(process.execPath,['-e',"require('node:fs').writeFileSync('example.md','after\\n')"],{cwd:root});
  send('item/completed',{item, completedAtMs:Date.now()});
  send('turn/completed',{turn:{id:'turn'}});
  await host.end;
  await new Promise(resolve => setImmediate(resolve));
  const review = api.reviews.get('thread');
  assert.equal(api.reviewFiles(review)[0].row.path,'example.md');
  assert.equal(api.reviewFiles(review)[0].row.added,1);
  assert.equal(api.reviewFiles(review)[0].row.removed,1);
  assert.equal(fs.readFileSync(file('example.md'),'utf8'),'after\n');
});
