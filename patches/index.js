'use strict';
const fs = require('node:fs');
const path = require('node:path');
const snippet = name => fs.readFileSync(path.join(__dirname, name), 'utf8');

// The workbench and webviews cannot read the extension's language files.
function localizedMessages(group) {
  const prefix = 'codexExplorerMenu.' + group + '.';
  const en = require('../package.nls.json');
  const zh = require('../package.nls.zh-cn.json');
  const messages = {};
  for (const key of Object.keys(en)) {
    if (!key.startsWith(prefix)) continue;
    messages[key.slice(prefix.length)] = {en:en[key], zh:zh[key] || en[key]};
  }
  return JSON.stringify(messages);
}

function webviewMessages(group) {
  return `const ideMessages = ${localizedMessages(group)};
function ideText(intl, key, nativeId) {
  const locale = (intl.locale || 'en').toLowerCase().replaceAll('_', '-');
  const label = ideMessages[key];
  if (nativeId && !/^en(-|$)/.test(locale) && !/^zh($|-(cn|hans)(-|$))/.test(locale))
    return intl.formatMessage({id:nativeId, defaultMessage:label.en});
  return /^zh(-|$)/.test(locale) ? label.zh : label.en;
}
`;
}

// The composer, permission picker and utility bar live in separate lazy chunks.
// Share the context type, while each composer owns its own mode picker.
function reviewContext(react) {
  return 'const codexReviewContext=window[Symbol.for("codex-ide.review-layout")]??=' +
    react + '.createContext(null);\n';
}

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
  const create = 'this.createEmptyPaneMessage(this.contentArea),this.updateCompositeBar();';
  const message = 'this.on("onmessage",({message:f,transfer:v})=>{';
  text = replaceOnce(text, create, create + 'registerCodexTitlePart(this);');

  // Observe host-to-webview notifications before delivery, including background tabs.
  // Resolve the service identifiers from this build instead of hard-coding minified names.
  const service = name => {
    const matches = [...text.matchAll(/\bvar ([\w$]+)=[\w$]+\("(codeEditorService|contextService|textFileService|editorService|textModelService|IWorkspaceEditService|fileService)"\)/g)]
      .filter(m => m[2] === name);
    if (matches.length !== 1) throw Error('Cannot identify ' + name);
    return matches[0][1];
  };
  text = replaceOnce(text, message, message + 'if(codexToolbarMessage(this,f)||codexInlineDiff.subscribe(this,f,' +
    '()=>this._instantiationService.invokeFunction(s=>({editors:s.get(' + service('editorService') +
    '),models:s.get(' + service('textModelService') + '),bulk:s.get(' + service('IWorkspaceEditService') +
    '),fs:s.get(' + service('fileService') + ')}))))return;');
  const sends = [...text.matchAll(/postMessage\(([\w$]+),[\w$]+\)\{(?=return this\._send\("message",)/g)];
  if (sends.length !== 1) throw Error('Cannot identify webview message delivery.');
  const [send] = sends;
  const offset = send.index + send[0].length;
  const observe = 'codexInlineDiff(this,' + send[1] + ',()=>this._instantiationService.invokeFunction(services=>[' +
    'services.get(' + service('codeEditorService') + '),services.get(' + service('contextService') + '),' +
    'services.get(' + service('textFileService') + ')]));';
  text = text.slice(0, offset) + observe + text.slice(offset);
  const diff = replaceOnce(snippet('vscode-diff.js'), 'CODEX_DIFF_LABELS', localizedMessages('diff'));
  return diff + '\n' + snippet('vscode-title.js') + '\n' + snippet('selection-drop.js') + '\n' + text;
}

// Read the same monochrome asset as Codex's "Usage remaining" menu.
// Only the SVG path coordinates are needed, never the menu's code or markup.
const usageIcon = {hint:'801801', find:'name:"usage-limits-light-16"'};
function usagePaths(file) {
  if (!file) return [];
  const text = fs.readFileSync(file, 'utf8');
  const start = text.indexOf(usageIcon.find);
  const body = /body:\['([^']+)'\]/.exec(text.slice(start, start + 2048))?.[1];
  if (!body) return [];
  return Array.from(body.matchAll(/<path d="([a-zA-Z0-9., +\-]+)"/g), match => match[1]);
}

const historyMenuAsset = {
  hint:'698949', find:'ZbbI(e,t,n){n.d(t,{K:', marker:'codex-ide-history-overflow',
  requires:['getItems:ra,renderItem:', 'leadingItems:tR'],
  edit(text) {
    // Let a history row control its menu using Codex's own hover/highlight state.
    text = replaceOnce(text, '[ns,nl]=(0,c.useState)(!1)',
      'localMenuState=(0,c.useState)(!1),[ns,nl]=e.historyMenuState??localMenuState');
    // Filter before Codex creates the dropdown and its keyboard handlers.
    return replaceOnce(text, 'getItems:ra,renderItem:',
      '/* codex-ide-history-overflow */getItems:e.historyItems?async()=>e.historyItems(await ra()):ra,renderItem:');
  }
};

// Share Codex's post-confirmation action, including its pending state, route
// change, optimistic removal and error handling. Other delete dialogs keep it too.
const historyDeleteAsset = {
  hint:'854784', find:'NQJQ(e,t,a){a.d(t,{ConfirmThreadDeletion:', marker:'codex-ide-history-delete',
  requires:['deleteConversation(a.threadId)', 'd.onDeleted?.()', 'onRetry:s'],
  edit(text) {
    const start = unique(text, 'async function(e,{threads:t,setPending:a,onRetry:s,onClose:o,leaveDeletedRoute:l,...d})');
    const end = unique(text, '(h,{...t,onClose:a})');
    if (end < start || text[end - 1] !== '}') throw Error('Unexpected Codex delete action.');
    const action = text.slice(start, end);
    text = text.slice(0, start) + 'deleteConfirmed' + text.slice(end);
    text = replaceOnce(text, 'DeleteThreadDialog:()=>v', 'DeleteThreadDialog:()=>v,deleteConfirmed:()=>deleteConfirmed');
    return replaceOnce(text, 'function v(e){', '/* codex-ide-history-delete */\nconst deleteConfirmed=' +
      action + ';\nfunction v(e){');
  }
};

// Codex bundles the same header twice, with different minified bindings.
// Either copy can be registered first, depending on the initial route.
function historyHeader(hint, header, jsx, back, visible, action, pair, title, titles, busy, tasks) {
  const find = 'njNY(e,t,n){n.d(t,{Header:()=>' + header + '});var ' + jsx + '=n("Kkz8")';
  const marker = 'codex-ide-history-' + header;
  return {
    hint, find, marker,
    requires: ['m=n("ygO2")', 'n("u0fC")', 'n("Wm8S")', 'function ed(e)',
      'header.recentChats', 'codex.recentTasksMenu.search', 'open-recent-tasks-menu'],
    edit(text, iconFile, menuFile) {
      const menuChunk = menuFile && /^(\d+)\./.exec(path.basename(menuFile))?.[1];
      if (!menuChunk) throw Error('Cannot locate the Codex thread menu.');
      const call = '(0,' + jsx + '.jsx)';
      const start = unique(text, find);
      const end = unique(text, 'description:"Back button label for returning to the previous screen"');
      if (end < start) throw Error('Unexpected Codex header layout.');
      let body = text.slice(start, end);
      body = replaceOnce(body, visible + '?' + call + '(' + back + ',{onClick:' + action + '}):null,', '');
      body = replaceOnce(body, 'showBackButton:' + visible, 'showBackButton:!1');
      const [settings, newChat] = header === 'eg' ? ['k.t', 'y.B'] : ['x.t', 'w.B'];
      body = replaceOnce(body, call + '(ep,{}),' + call + '(' + settings + ',{}),' + call + '(' + newChat + ',{})',
        call + '(' + newChat + ',{iconAsset:historyPlus}),' + call + '(' + settings + ',{})');
      const [fallback, actions] = pair.split(',');
      body = replaceOnce(body, 'extension:py-row-y",children:[' + pair + ']',
        'extension:py-row-y",children:' + call + '(CodexToolbar,{fallback:' + fallback +
        ',actions:' + actions + ',title:' + title + ',titles:' + titles + ',busy:' + busy + ',tasks:' + tasks + '})');
      body = replaceOnce(body, 'className:"draggable extension:px-panel"',
        '"data-ide-chat-header":"",className:"draggable extension:px-panel"');
      const row = header === 'eg' ? 'T.h' : 'j.h';
      body = replaceOnce(body, '(' + row + ',{conversationId:n.conversation.conversationId,',
        '(CodexHistoryRow,{chat:n.conversation,conversationId:n.conversation.conversationId,');
      body = replaceOnce(body, 'function ed(e)', '/* ' + marker + ' */\n' +
        webviewMessages('tabs') + replaceOnce(snippet('history.js'), 'HISTORY_MENU_CHUNK', menuChunk) +
        '\n' + snippet('tabs.js') + '\nfunction ed(e)');
      const result = text.slice(0, start) + body + text.slice(end);
      // Only the thread page passes this menu. Leave other header actions intact.
      return header === 'ef' ? replaceOnce(result, 'allowInitialRouteBack:R,onBack:u,title:c,trailing:h',
        'allowInitialRouteBack:R,onBack:u,title:c') : result;
    }
  };
}

// Chunk numbers are hints. The content and anchors identify each Codex module.
const recipes = [
  historyMenuAsset,
  historyDeleteAsset,
  historyHeader('258045', 'eg', 'a', 'ek', '_', 'A', 'i,l', 'w', 'F', 'B', 'M'),
  historyHeader('360989', 'ef', 'r', 'ex', 'A', 'C', 'a,o', 'b', 'N', 'L', 'P'),
  {
    hint:'900418',
    find:'"data-above-composer-conversation-id":rr',
    marker:'codex-ide-review-summary',
    requires:['d=n("PsLZ")', 'c=n("Wm8S")', 'tJ=a.g(J.P)', 'let re="local"===tJ.value.kind?tJ.value.conversationId:null'],
    edit(text) {
      text = replaceOnce(text, 'tK=tD[290],tK}function eO(e)',
        'tK=tD[290],(0,r.jsx)(CodexReviewLayout,{threadId:"main"===tJ.value.placement?re:null,children:tK})}function eO(e)');
      return replaceOnce(text, 'function eG(e)', reviewContext('d') + webviewMessages('review') +
        'Object.assign(ideMessages,' + localizedMessages('diff') + ');\n' +
        snippet('review-summary.js') + '\nfunction eG(e)');
    }
  },
  {
    hint:'801801',
    find:'ComposerUtilityBar:()=>oT',
    marker:'codex-ide-review-mode',
    requires:['h=o("PsLZ")', 'let tC=(0,h.memo)', 'oG=ts||eV?oC:null'],
    edit(text) {
      text = replaceOnce(text, 'function oT(e)', '/* codex-ide-review-mode */' +
        reviewContext('h') + 'function oT(e)');
      // Only move the run-location picker. Some layouts put the project picker here.
      return replaceOnce(text, 'children:[oH,oU,null,oG,oq,null,oK]',
        'children:[oH,oU,null,(0,n.jsx)(codexReviewContext.Consumer,' +
        '{children:layout=>layout?layout.utility(oG,oG?.type===tC):oG}),oq,null,oK]');
    }
  },
  {
    hint:'264708',
    find:'uU9h(e,t,i){i.d(t,{m:()=>C})',
    marker:'codex-ide-history-toolbar-tooltips',
    requires:['triggerRef:h,contentRef:d', 'B?.triggerRef.current'],
    edit(text) {
      // Tooltip content is portaled outside the toolbar, including New chat and Settings.
      const content = '"data-tooltip-keyboard-navigation":B?.interactive||void 0,';
      return replaceOnce(text, content, content +
        '/* codex-ide-history-toolbar-tooltips */"data-ide-toolbar-tooltip":B?.triggerRef.current?.closest?.("[data-ide-toolbar]")?"":void 0,');
    }
  },
  {
    hint: '752753',
    find: '"add-context-file",rv.view.dom',
    marker: 'local-codex-file-drop-v1',
    requires: ['p=n("PsLZ")', 'ia="/"===', 'addFileDescriptorsAsMentions:dH',
      'q=n("fo2r")', 'tt=n("gPv1")', 'dD=n("F9Qp")', 'q.y(tt.Q)', 'n("vuOj")',
      'text$:m,input:p,attachmentRef:h', 'isResponseInProgress:w,isImageOrVoiceActive:b'],
    edit(text, iconFile) {
      text = replaceOnce(text, ',rt.o("add-context-file",rv.view.dom,e8);', snippet('composer-drop.js'));
      // Place the summary against the input itself, below banners and queued turns.
      text = replaceOnce(text, 'children:[c,u,M.suggestions,M.body,m]',
        'children:[c,u,M.suggestions,(0,o.jsx)(codexReviewContext.Consumer,' +
        '{children:layout=>layout?.summary??null}),M.body,m]');
      // Both the regular and compact permission buttons use this component.
      text = replaceOnce(text, 'function sJ(e){let t,n,r,i,l=(0,a.c)(7)',
        reviewContext('p') + 'function sJ(e){let t,n,r,i,l=(0,a.c)(7)');
      text = replaceOnce(text, 'i=(0,o.jsx)(aL.V,{...n,open:u})',
        'i=(0,o.jsxs)(o.Fragment,{children:[(0,o.jsx)(aL.V,{...n,open:u}),' +
        '(0,o.jsx)(codexReviewContext.Consumer,{children:layout=>layout?.modeSlot??null})]})');
      const model = 'function s6(e){let t,n,r,i,l,u,m,p,h,g=';
      const icon = 'const codexUsagePaths = ' + JSON.stringify(usagePaths(iconFile)) + ';\n';
      text = replaceOnce(text, model, icon + webviewMessages('quota') + snippet('usage.js') + '\n' + model);
      // Propagate response state independently of Codex's cached picker element.
      text = replaceOnce(text, 'u[13],l}var re=n("CSxw")',
        'u[13],(0,o.jsx)(CodexUsageActive.Provider,{value:!!p.status.isResponseInProgress&&' +
        '!p.status.isPersistentTurnSleeping&&!p.view.isQuestionOpen&&!y.isStopping,children:l})}var re=n("CSxw")');
      return replaceOnce(text, 'children:[l,u,m]}),g[30]=l,g[31]=u,g[32]=m',
        'children:[l,v&&u?(0,o.jsx)(CodexUsage,{}):null,u,m]}),g[30]=l,g[31]=u,g[32]=m');
    }
  },
  {
    hint: '613960',
    find: 'autoReviewStats:C,hookStats:k',
    marker: 'data-codex-turn-fork',
    requires: [
      'forkDisabled:M,forkLabel:N,isForking:P,onFork:T', 't$=n("ygO2")',
      'I=n("OHeG")', 'L=n("N3ow")', 'ej=n("bf6R")', 'l=n("i2sC")',
      'id:"codex.unifiedDiff.filesChanged"', 'id:"codex.unifiedDiff.editedFiles"', 'inProgressDiffSummary:l'
    ],
    edit(text) {
      // Both the progress row and the completed file card use the same turn renderer.
      text = replaceOnce(text, 'tsP6(e,t,n){n.d(t,{a:()=>ed});',
        'tsP6(e,t,n){n.d(t,{a:()=>codexHiddenTurnDiff});function codexHiddenTurnDiff(){return null}');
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
      'l=n("cuHO")', 'u=n("fo2r")', 'd=n("PsLZ")', 'x=n("OWtl")', 'n1=(void 0===tV?0:tV)',
      '[nj,nP]=(0,d.useState)(!1)', 'then(()=>n("njNY"))).Header'
    ],
    edit(text, iconFile, menuFile, deleteFile) {
      // The thread already loaded the shared header. Avoid a blank toolbar while
      // the home page's lazy loader resolves, keeping the lazy path for cold starts.
      const lazyLoad = 'u._(async()=>(await n.e(';
      text = replaceOnce(text, 'Z=' + lazyLoad, `Z=function CodexHomeHeader(props){
    const [Header]=n("PsLZ").useState(()=>n.m?.njNY?n("njNY").Header:LazyHeader);
    return (0,r.jsx)(Header,props);
},LazyHeader=` + lazyLoad);
      const row = 'function eo(e){let t,n,i,o,c,d,h,f,m,g,C,v,_,y,w,x=';
      text = replaceOnce(text, 'onArchiveRequest:eZ,',
        'onArchiveRequest:eZ,historyMenu:e.historyMenu,quickDeleteId:null==tu&&!tJ&&!ri?eW:null,');
      const chunk = /^(\d+)\./.exec(path.basename(deleteFile))?.[1];
      if (!chunk) throw Error('Cannot locate the Codex delete action.');
      text = replaceOnce(text, row, webviewMessages('history') +
        replaceOnce(snippet('quick-delete.js'), 'HISTORY_DELETE_CHUNK', chunk) + '\n' + row);
      // Store true for archive, or a request bound to the chosen thread for delete.
      // Use the row's existing focus, Escape and blur handlers for both confirmations.
      text = replaceOnce(text, '[nE,nA]=(0,d.useState)(!1)',
        '[confirmation,nA]=(0,d.useState)(!1),nE=!!confirmation');
      text = replaceOnce(text, 'let rH=eM,rF=nR',
        'let rH=nQ?historyConfirmLabel(np,confirmation):eM,rF=nR');
      text = replaceOnce(text, 'autoFocus:!0,"aria-describedby":nm,size:"3xs",color:"danger",variant:"soft"',
        'autoFocus:!0,"aria-describedby":nm,size:"3xs",color:confirmation?.target?"danger":"secondary",variant:"soft"');
      text = replaceOnce(text, 'nA(!1),nF?.()', 'nA(!1),confirmation?.target?confirmation.confirm():nF?.()');
      // Give the timestamp slot the action count even when Codex only reserves 26px.
      const slot = 'rS&&"min-w-[26px]",eb),';
      text = replaceOnce(text, slot, slot +
        '...e.historyMenu&&rh&&{"data-ide-history-space":nj?"open":"idle",style:{"--ide-action-count":n1}},');
      text = replaceOnce(text, 'w=x[38],w}function es(e)',
        'w=x[38],historyActions(w,e.quickDelete,e.historyMenu)}function es(e)');
      return replaceOnce(text, 'let n9=ec;', `let n9=ec;
if(confirmation?.target && (!n$ || tx!=null || confirmation.target.threadId!==e.quickDeleteId ||
    !quickDeleteTarget(tX,e.quickDeleteId,tb?.type))) nA(false);
if(null==tx&&(e.historyMenu||e.quickDeleteId)){
    const target=ec&&quickDeleteTarget(tX,e.quickDeleteId,tb?.type);
    if(target||e.historyMenu){
        const menu=e.historyMenu&&d.createElement(e.historyMenu,{historyMenuState:[nj,nP]});
        n9=ec?d.cloneElement(ec,{quickDelete:target&&{target,onRequest:nA},historyMenu:menu}):
            historyActions(d.createElement("div",{className:X}),null,menu);
        n1+=Number(!!target)+Number(!!menu);
    }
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
  const sources = [...recipes, usageIcon];
  const preferred = names.filter(name => sources.some(r => name.startsWith(r.hint + '.')));
  function scan(files, wanted) {
    for (const name of files) {
      const file = path.join(dir, name);
      const bytes = fs.readFileSync(file);
      for (const recipe of wanted) {
        if (!bytes.includes(recipe.find) && !(recipe.marker && bytes.includes(recipe.marker))) continue;
        if (found.has(recipe)) throw Error('Ambiguous Codex module: ' + recipe.hint);
        found.set(recipe, file);
      }
    }
  }
  scan(preferred, sources);
  const missing = sources.filter(recipe => !found.has(recipe));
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
        return recipe.edit(text, found.get(usageIcon), found.get(historyMenuAsset), found.get(historyDeleteAsset));
      }
    };
  });
}

module.exports = {workbench, locateAssets};
