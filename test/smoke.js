'use strict';
// Usage: node test/smoke.js [unmodified-cursor-app unmodified-codex-extension]
// All write tests run in a temporary copy.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const patcher = require('../lib/patcher');
const spec = require('../patches/manifest.json');
const pkg = require('../package.json');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'patches', name), 'utf8');
const menus = pkg.contributes.menus['explorer/context'];
assert.equal(menus.length, 3);
assert.deepEqual(menus.filter(x => x.when.includes('!explorerResourceIsFolder')).map(x => x.command),
  ['codexExplorerMenu.addFileToChat']);
const id = '11111111-1111-1111-1111-111111111111';
const jsx = (tag, props) => props;
let forks = 0;
const ctx = {
  n: key => key === 'PsLZ' ? { useState: () => [0], useEffect() {} } : {},
  a:{jsx, A:()=>''}, s:{jsx}, I:{}, L:{}, ej:{}, t$:{}, l:{}, id,
  click: () => forks++
};
vm.createContext(ctx);
for (const name of ['quick-delete.js','wrapper-relative-time.js','wrapper-fork.js']) {
  vm.runInContext(read(name), ctx);
}
assert.equal(ctx.quickDeleteTarget('local', id, 'idle').threadId, id);
for (const args of [['remote',id,'idle'],['local',id,'running'],['local','bad','idle']]) {
  assert.equal(ctx.quickDeleteTarget(...args), null);
}
const button = ctx.nc({onFork:ctx.click}).children;
assert.equal(button.content.children, 'Fork');
const event = {stopPropagation(){}, preventDefault(){}};
button.children.onContextMenu(event);
assert.equal(forks, 0);
button.children.onClick(event);
assert.equal(forks, 1);
const now = +new Date(2026,11,21,22,11,29);
for (const [seconds, label] of [[1,'Just now'],[540,'9m ago'],[7200,'2h ago'],[259200,'3d ago']]) {
  const out = ctx.localChatTime({sentAtMs: now, nowMs: now + seconds*1000});
  assert.equal(out.children.children, label);
  assert.equal(out.content.children, 'December 21, 2026 at 10:11:29 PM');
}
let handle, cleanup;
const dom = {isConnected:true, closest:()=>null, contains:el=>el===dom};
const win = {innerWidth:800,innerHeight:600,origin:'test',document:{elementFromPoint:x=>x<400?dom:null},
  addEventListener:(_,f)=>{handle=f;}, removeEventListener:()=>{handle=null;},clearTimeout(){}};
dom.ownerDocument = {defaultView:win};
const output = [];
const state = {schema:{nodes:{atMention:{}}},selection:{to:7}};
const rv = {view:{dom,state,editable:true,focus(){}},insertMentionNodeInRange:(_,attrs)=>output.push(attrs.path)};
vm.runInNewContext(read('composer-drop.js'), {rv,p:{useEffect:fn=>{cleanup=fn();}},ia:'C:/demo',dH(){}});
const msg={type:'local-codex-file-drop-v1',drop:true,paths:['C:/demo/a b.lua','D:/other.txt'],x:0.75,y:0.5};
const incoming={data:msg,origin:'test',isTrusted:true,source:{}};
handle(incoming);
assert.equal(output.length,0);
msg.x=0.2;
handle({...incoming,origin:'wrong'});
assert.equal(output.length,0);
handle(incoming);
assert.deepEqual(output,['a b.lua','D:/other.txt']);
cleanup();
assert.equal(handle,null);
console.log('Menu, drag/drop, fork, time and delete checks passed.');

if (process.argv.length > 2) {
  const [cursor,codex]=process.argv.slice(2);
  assert.ok(cursor && codex);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'codex-ide-test-'));
  try {
    const roots={cursor:path.join(tmp,'app'),codex:path.join(tmp,'extension')};
    const backup=path.join(tmp,'backup');
    for(const row of [...spec.files, {scope:'cursor',file:'product.json'},
      {scope:'cursor',file:'package.json'},{scope:'codex',file:'package.json'}]){
      const dst=path.join(roots[row.scope],row.file);
      fs.mkdirSync(path.dirname(dst),{recursive:true});
      fs.copyFileSync(path.join(row.scope==='cursor'?cursor:codex,row.file),dst);
    }
    const states=()=>patcher.inspect(roots,backup).map(i=>i.state);
    assert.ok(states().every(v=>v==='original'));
    const last=path.join(roots.codex,spec.files.at(-1).file);
    const clean=fs.readFileSync(last);
    fs.appendFileSync(last,' ');
    assert.throws(()=>patcher.apply(roots,backup,'enable'),/Unrecognized/);
    assert.equal(states()[0],'original');
    fs.writeFileSync(last,clean);
    assert.equal(patcher.apply(roots,backup,'enable'),6);
    assert.ok(states().every(v=>v==='applied'));
    assert.equal(patcher.apply(roots,backup,'enable'),0);
    assert.equal(patcher.apply(roots,backup,'restore'),6);
    assert.ok(states().every(v=>v==='original'));
    console.log('Six files patched and restored successfully.');
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
