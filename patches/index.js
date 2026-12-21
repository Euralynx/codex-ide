'use strict';
const fs = require('node:fs');
const path = require('node:path');
const snippet = name => fs.readFileSync(path.join(__dirname, name), 'utf8');

function unique(text, anchor) {
  const at = text.indexOf(anchor);
  if (at < 0 || text.indexOf(anchor, at + anchor.length) !== -1)
    throw Error('Expected one occurrence of ' + anchor);
  return at;
}

function workbench(text) {
  const call = /this\._registerMessageHandler\(([\w$]+)\),this\._webviewFindWidget&&([\w$]+)\.appendChild\(/g;
  const matches = [...text.matchAll(call)];
  if (matches.length !== 1) throw Error('Cannot identify the webview mount method.');
  const [match] = matches;
  const [, host, container] = match;
  const start = text.lastIndexOf('mountTo(' + container + ',' + host + '){', match.index);
  const mount = text.slice(start, match.index);
  if (start < 0 || !mount.includes('this._initElement(') ||
      !text.includes('_stopBlockingIframeDragEvents(){') || !text.includes('this._send("message"'))
    throw Error('Unsupported webview structure.');
  if (!mount.includes('this._mountDisposables.clear()'))
    throw Error('Unsupported VS Code webview lifecycle.');

  const at = match.index + match[0].indexOf(',');
  const code = snippet('vscode-drop.js');
  const install = ';/* Codex IDE drop */\n((container, host) => {\n' + code +
    '\n})(' + container + ',' + host + ');\n';
  text = text.slice(0, at) + install + text.slice(at + 1);

  // Hook only Monaco's selection drag controller. Let it handle every other target.
  if (!text.includes('this._editor.onMouseDrop(') || !text.includes('_onEditorMouseDropCanceled(){'))
    throw Error('Unsupported editor drag lifecycle.');
  const begin = 'this._mouseState.isDragAndDrop=!0,this._isActive=!0,this._mouseMoveMonitor.startMonitoring(this._viewHelper.viewLinesDomNode,';
  const index = unique(text, begin);
  text = text.slice(0, index) + 'beginCodexSelectionDrag(this._viewHelper.viewLinesDomNode.ownerDocument);' + text.slice(index);
  for (const action of ['Drag', 'Drop']) {
    const pattern = new RegExp('_onEditorMouse' + action + '\\(([\\w$]+)\\)\\{', 'g');
    const hooks = [...text.matchAll(pattern)];
    if (hooks.length !== 1) throw Error('Cannot identify editor mouse ' + action);
    const [hook] = hooks;
    const offset = hook.index + hook[0].length;
    const finish = action === 'Drop' ? 'this._onEditorMouseDropCanceled()' : 'this._removeDecoration()';
    const code = 'if(routeCodexSelectionDrag(this._editor,' + hook[1] + ',' + (action === 'Drop') +
      '))return ' + finish + ';';
    text = text.slice(0, offset) + code + text.slice(offset);
  }
  return snippet('selection-drop.js') + '\n' + text;
}

// Chunk numbers are hints. The content and anchors identify each Codex module.
const recipes = [
  {
    hint: '752753',
    find: '"add-context-file",rv.view.dom',
    marker: 'local-codex-file-drop-v1',
    requires: ['p=n("PsLZ")', 'ia="/"===', 'addFileDescriptorsAsMentions:dH'],
    edit(text) {
      return replaceOnce(text, ',rt.o("add-context-file",rv.view.dom,e8);', snippet('composer-drop.js'));
    }
  },
  {
    hint: '613960',
    find: 'autoReviewStats:C,hookStats:k',
    marker: 'data-codex-turn-fork',
    requires: [
      'forkDisabled:M,forkLabel:N,isForking:P,onFork:T', 't$=n("ygO2")',
      'I=n("OHeG")', 'L=n("N3ow")', 'ej=n("bf6R")', 'l=n("i2sC")'
    ],
    edit(text) {
      return replaceOnce(text, 'function nc(e){let t,n,s,l,r,o,d,c,u,m,p,f,h,g,v,x,y,j=',
        snippet('fork.js') + 'function localOriginalTurnActions(e){let t,n,s,l,r,o,d,c,u,m,p,f,h,g,v,x,y,j=');
    }
  },
  {
    hint: '781686',
    find: 'sentAtMs:p,nowMs:h,weekdayFormat:f',
    marker: 'data-chat-relative-time',
    requires: ['s=n("Kkz8")', 'a=n("on57")'],
    edit(text) {
      return replaceOnce(text, 'function c(e){let t,n,c,u=(0,i.c)',
        snippet('relative-time.js') + 'function originalSentTime(e){let t,n,c,u=(0,i.c)');
    }
  },
  {
    hint: '388825',
    find: 'useStableTrailingRail:t8',
    marker: 'data-codex-quick-delete',
    requires: [
      'conversationId:eW', 'disabled:tJ', 'isCodexCloudTask:ri', 'renderActions:tu', 'hostId:tX',
      'l=n("cuHO")', 'u=n("fo2r")', 'd=n("PsLZ")', 'x=n("OWtl")', 'n1=(void 0===tV?0:tV)'
    ],
    edit(text) {
      const row = 'function eo(e){let t,n,i,o,c,d,h,f,m,g,C,v,_,y,w,x=';
      text = replaceOnce(text, 'onArchiveRequest:eZ,', 'onArchiveRequest:eZ,quickDeleteId:null==tu&&!tJ&&!ri?eW:null,');
      text = replaceOnce(text, row, snippet('quick-delete.js') + '\n' + row);
      text = replaceOnce(text, 'w=x[38],w}function es(e)', 'w=x[38],quickDeletePair(w,e.quickDeleteTarget)}function es(e)');
      return replaceOnce(text, 'let n9=ec;', `let n9=ec;
if(ec&&e.quickDeleteId&&null==tx){
    const target=quickDeleteTarget(tX,e.quickDeleteId,tb?.type);
    if(target){n9=d.cloneElement(ec,{quickDeleteTarget:target});n1+=1}
}
`);
    }
  }
];

function replaceOnce(text, anchor, replacement) {
  const at = unique(text, anchor);
  return text.slice(0, at) + replacement + text.slice(at + anchor.length);
}

function locateAssets(dir) {
  const names = fs.readdirSync(dir, {withFileTypes:true})
    .filter(f => f.isFile() && f.name.endsWith('.js')).map(f => f.name);
  const found = new Map();
  const preferred = names.filter(name => recipes.some(r => name.startsWith(r.hint + '.')));
  function scan(files, wanted) {
    for (const name of files) {
      const file = path.join(dir, name);
      const bytes = fs.readFileSync(file);
      for (const recipe of wanted) {
        if (!bytes.includes(recipe.find) && !bytes.includes(recipe.marker)) continue;
        if (found.has(recipe)) throw Error('Ambiguous Codex module: ' + recipe.hint);
        found.set(recipe, file);
      }
    }
  }
  scan(preferred, recipes);
  const missing = recipes.filter(recipe => !found.has(recipe));
  if (missing.length) scan(names.filter(name => !preferred.includes(name)), missing);
  return recipes.map(recipe => {
    if (!found.has(recipe)) throw Error('Cannot locate Codex module for ' + recipe.marker);
    const file = found.get(recipe);
    return {
      file,
      marker: recipe.marker,
      edit(text) {
        for (const token of recipe.requires) {
          if (!text.includes(token)) throw Error('Missing Codex code in ' + path.basename(file) + ': ' + token);
        }
        return recipe.edit(text);
      }
    };
  });
}

module.exports = {workbench, locateAssets};
