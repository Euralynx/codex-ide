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

// Capture bindings from a unique piece of the native component. A changed
// or ambiguous signature must fail during planning, before any files are written.
function capture(text, pattern) {
  const matches = [...text.matchAll(pattern)];
  if (matches.length !== 1) throw Error('Expected one Codex match for ' + pattern.source);
  return matches[0];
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
  const bindings = [...text.matchAll(/(?:\bvar |,)([\w$]+)=[\w$]+\("(codeEditorService|contextService|textFileService|editorService|textModelService|IWorkspaceEditService|fileService|hostService|notificationService|storageService|commandService)"\)/g)];
  const service = name => {
    const matches = bindings.filter(m => m[2] === name);
    if (matches.length !== 1) throw Error('Cannot identify ' + name);
    return matches[0][1];
  };
  const reviewServices = ['codeEditorService', 'contextService', 'textFileService', 'storageService']
    .map(name => name + ':s.get(' + service(name) + ')').join(',') + ',commands:s.get(' + service('commandService') + '),fs:s.get(' + service('fileService') + ')';
  text = replaceOnce(text, message, message + 'if(codexToolbarMessage(this,f,' +
    '()=>this._instantiationService.invokeFunction(s=>({host:s.get(' + service('hostService') +
    '),workspace:s.get(' + service('contextService') + '),fs:s.get(' + service('fileService') +
    '),notifications:s.get(' + service('notificationService') + ')})))||codexInlineDiff.subscribe(this,f,' +
    '()=>this._instantiationService.invokeFunction(s=>({editors:s.get(' + service('editorService') +
    '),models:s.get(' + service('textModelService') + '),bulk:s.get(' + service('IWorkspaceEditService') +
    '),' + reviewServices + '}))))return;');
  const sends = [...text.matchAll(/postMessage\(([\w$]+),[\w$]+\)\{(?=return this\._send\("message",)/g)];
  if (sends.length !== 1) throw Error('Cannot identify webview message delivery.');
  const [send] = sends;
  const offset = send.index + send[0].length;
  const observe = 'codexInlineDiff(this,' + send[1] + ',()=>this._instantiationService.invokeFunction(s=>({' +
    reviewServices + '})));';
  text = text.slice(0, offset) + observe + text.slice(offset);
  const [, algorithms] = capture(text, /(?:\bvar |,)([\w$]+)=\{getLegacy:\(\)=>new [\w$]+,getDefault:\(\)=>new [\w$]+/g);
  const diff = replaceOnce(replaceOnce(snippet('vscode-diff.js'), 'CODEX_DIFF_LABELS',
    localizedMessages('diff')), 'CODEX_LINES_DIFF', algorithms);
  const title = replaceOnce(snippet('vscode-title.js'), 'CODEX_WORKSPACE_LABELS', localizedMessages('workspace'));
  return diff + '\n' + title + '\n' + snippet('selection-drop.js') + '\n' + text;
}

// Read the same monochrome asset as Codex's "Usage remaining" menu.
// Only the SVG path coordinates are needed, never the menu's code or markup.
const usageIcon = {hint:'21628', previous:'801801', find:'name:"usage-limits-light-16"'};
function usagePaths(file) {
  if (!file) return [];
  const text = fs.readFileSync(file, 'utf8');
  const start = text.indexOf(usageIcon.find);
  const body = /body:\['([^']+)'\]/.exec(text.slice(start, start + 2048))?.[1];
  if (!body) return [];
  return Array.from(body.matchAll(/<path d="([a-zA-Z0-9., +\-]+)"/g), match => match[1]);
}

const historyMenuAsset = {
  hint:'698949', find:'leadingItems:', marker:'codex-ide-history-overflow',
  requires:['(e,t,n){n.d(t,{K:()=>', 'preserveBrowserContextMenu:!0', 'n("PsLZ")', 'triggerButtonSize:'],
  edit(text) {
    const [state, pair, initial] = capture(text, /(\[[\w$]+,[\w$]+\])=(\(0,[\w$]+\.useState\)\(!1\))(?=,\[[\w$]+,[\w$]+\]=\(0,[\w$]+\.useState\)\(null\))/g);
    const [menu, items] = capture(text, /getItems:([\w$]+),renderItem:/g);
    text = replaceOnce(text, state, 'localMenuState=' + initial + ',' + pair +
      '=e.historyMenuState??localMenuState');
    return replaceOnce(text, menu, '/* codex-ide-history-overflow */getItems:e.historyItems?' +
      'async()=>e.historyItems(await ' + items + '()):' + items + ',renderItem:');
  }
};

// Reuse Codex's own confirmed action, including optimistic removal and retries.
const historyDeleteAsset = {
  hint:'898435', previous:'854784', find:'{ConfirmThreadDeletion:()=>', marker:'codex-ide-history-delete',
  requires:['deleteConversation(a.threadId)', '.onDeleted?.()', 'onRetry:s'],
  edit(text) {
    const [dialog, name] = capture(text, /DeleteThreadDialog:\(\)=>([\w$]+)/g);
    const start = capture(text, /async function\(e,\{threads:t,setPending:a,onRetry:s,onClose:\w+,leaveDeletedRoute:\w+,\.\.\.\w+\}\)/g).index;
    const end = capture(text, /\([A-Za-z]+,\{\.\.\.t,onClose:a\}\)/g).index;
    const action = text.slice(start, end);
    if (!action.endsWith('}') || !action.includes('deleteConversation(a.threadId)'))
      throw Error('Unexpected Codex delete action.');
    text = text.slice(0, start) + 'deleteConfirmed' + text.slice(end);
    text = replaceOnce(text, dialog, dialog + ',deleteConfirmed:()=>deleteConfirmed');
    const component = 'function ' + name + '(e){';
    return replaceOnce(text, component, '/* codex-ide-history-delete */\nconst deleteConfirmed=' +
      action + ';\n' + component);
  }
};

// The loader uses the bundled ID even when the filename or its hash changes.
function chunkId(file) {
  if (!file) throw Error('Missing Codex chunk.');
  const [, id] = capture(fs.readFileSync(file, 'utf8'), /export const __rspack_esm_ids=\[(\d+)\];/g);
  return id;
}

// Both routes bundle Header. Only the thread page passes a trailing menu.
// Keep the existing marker strings so previous installs remain restorable.
function historyHeader(hint, previous, thread) {
  const marker = thread ? 'codex-ide-history-ef' : 'codex-ide-history-eg';
  return {
    hint, previous, find:'{Header:()=>', marker,
    matches: bytes => bytes.includes('.Header,{allowInitialRouteBack:') === thread,
    requires: ['n("ygO2")', 'n("u0fC")', 'n("Wm8S")',
      'header.recentChats', 'codex.recentTasksMenu.search', 'open-recent-tasks-menu'],
    edit(text, iconFile, menuFile) {
      const menuChunk = chunkId(menuFile);
      const [, menuModule] = capture(fs.readFileSync(menuFile, 'utf8'),
        /([a-zA-Z_$][\w$]*)\(e,t,n\)\{n\.d\(t,\{K:\(\)=>[\w$]+\}\);var [\w$]+=n\("Kkz8"\)/g);
      const start = capture(text, /\(e,t,n\)\{n\.d\(t,\{Header:\(\)=>[\w$]+\}\);var [\w$]+=n\("Kkz8"\)/g).index;
      const end = unique(text, 'id:"header.back"');
      if (end < start) throw Error('Unexpected Codex header layout.');
      let body = text.slice(start, end);
      const [, titleSignal] = capture(body, /([\w$]+)=[\w$]+\.i\([\w$]+\.u,\(e,\{get:t\}\)=>e\.map\(e=>\{let n=t\([\w$]+\.o,e\)\?\.summary/g);
      const [, busy] = capture(body, /([\w$]+)=[\w$]+\.i\([\w$]+\.u,\(e,\{get:t\}\)=>e\.filter\(e=>t\([\w$]+\.o,e\)\?\.isConversationInProgress\)/g);
      const [, title] = capture(body, /allowInitialRouteBack:[\w$]+,title:([\w$]+),onBack:[\w$]+,trailing:[\w$]+/g);
      const [backProps, tasks, action, visible] = capture(body, /mergedTasks:([\w$]+),onBack:([\w$]+),showBackButton:([\w$]+)(?=\}\))/g);
      const [back, flag, call, handler] = capture(body, /([\w$]+)\?(\(0,[\w$]+\.jsx\))\([\w$]+,\{onClick:([\w$]+)\}\):null,(?=\2\([\w$]+\.\$,\{color:"ghostActive")/g);
      if (flag !== visible || handler !== action) throw Error('Inconsistent Codex back button bindings.');
      body = replaceOnce(body, back, '');
      body = replaceOnce(body, backProps, backProps.replace('showBackButton:' + visible, 'showBackButton:!1'));
      const [buttons, settings, newChat] = capture(body, /\(0,[\w$]+\.jsx\)\([\w$]+,\{\}\),(\(0,[\w$]+\.jsx\)\([\w$]+\.t,\{\}\)),(\(0,[\w$]+\.jsx\)\([\w$]+\.B,\{\}\))/g);
      body = replaceOnce(body, buttons, newChat.replace('{}', '{iconAsset:historyPlus}') + ',' + settings);
      const [toolbar, fallback, actions] = capture(body, /extension:py-row-y",children:\[([a-zA-Z_$][\w$]*),([a-zA-Z_$][\w$]*)\]/g);
      body = replaceOnce(body, toolbar, 'extension:py-row-y",children:' + call + '(CodexToolbar,{fallback:' + fallback +
        ',actions:' + actions + ',title:' + title + ',titles:' + titleSignal + ',busy:' + busy + ',tasks:' + tasks + '})');
      body = replaceOnce(body, 'className:"draggable extension:px-panel"',
        '"data-ide-chat-header":"",className:"draggable extension:px-panel"');
      const [rowCall, row, props, item] = capture(body, /\(([\w$]+\.h),\{(conversationId:([\w$]+)\.conversation\.conversationId,hostId:\3\.conversation\.hostId,)/g);
      body = replaceOnce(body, rowCall, '(CodexHistoryRow,{chat:' + item + '.conversation,' + props);
      const [, list] = capture(body, /\.jsx\)\(([\w$]+),\{localConversations:[\w$]+,onClose:[\w$]+,autoFocusSearch:/g);
      const entry = 'function ' + list + '(e)';
      let history = replaceOnce(snippet('history.js'), 'HISTORY_MENU_CHUNK', menuChunk);
      history = history.replaceAll('HISTORY_MENU_MODULE', () => menuModule);
      history = replaceOnce(history, 'HISTORY_ROW', row);
      history = replaceOnce(history, 'HISTORY_LIST', list);
      body = replaceOnce(body, entry, '/* ' + marker + ' */\n' +
        webviewMessages('tabs') + history +
        '\n' + snippet('tabs.js') + '\n' + entry);
      const result = text.slice(0, start) + body + text.slice(end);
      // Only the thread page passes this menu. Leave other header actions intact.
      if (!thread) return result;
      const [trailing, keep] = capture(result, /(\.Header,\{allowInitialRouteBack:[\w$]+,onBack:[\w$]+,title:[\w$]+),trailing:[\w$]+(?=\})/g);
      return replaceOnce(result, trailing, keep);
    }
  };
}

// Chunk numbers are hints. The content and anchors identify each Codex module.
const recipes = [
  historyMenuAsset,
  historyDeleteAsset,
  historyHeader('408433', '258045', false),
  historyHeader('276539', '360989', true),
  {
    hint:'900418',
    find:'CodexComposerAdapter:()=>',
    marker:'codex-ide-review-summary',
    requires:['d=n("PsLZ")', 'c=n("Wm8S")', '"data-above-composer-conversation-id":', '"data-codex-composer-root":'],
    edit(text) {
      const [, adapter] = capture(text, /CodexComposerAdapter:\(\)=>([\w$]+)/g);
      const component = 'function ' + adapter + '(e)';
      const [, id, mode] = capture(text, /let (\w+)="local"===(\w+)\.value\.kind\?\2\.value\.conversationId:null/g);
      const [end, root] = capture(text, /:(\w+)=\w+\[\d+\],\1(?=\}function \w+\(e\)\{return"plan-mode"===e\.id)/g);
      text = replaceOnce(text, end, end.slice(0, -root.length) + '(0,r.jsx)(CodexReviewLayout,' +
        '{threadId:"main"===' + mode + '.value.placement?' + id + ':null,children:' + root + '})');
      return replaceOnce(text, component, reviewContext('d') + webviewMessages('review') +
        'Object.assign(ideMessages,' + localizedMessages('diff') + ');\n' +
        snippet('review-summary.js') + '\n' + component);
    }
  },
  {
    hint:'21628', previous:'801801',
    find:'ComposerUtilityBar:()=>',
    marker:'codex-ide-review-mode',
    requires:['h=o("PsLZ")', 'n=o("Kkz8")'],
    edit(text) {
      const [, bar] = capture(text, /ComposerUtilityBar:\(\)=>(\w+)/g);
      const [, picker] = capture(text, /let (\w+)=\(0,h\.memo\)/g);
      const component = 'function ' + bar + '(e)';
      text = replaceOnce(text, component, '/* codex-ide-review-mode */' + reviewContext('h') + component);
      // Only move the run-location picker. Some layouts put the project picker here.
      const [children, mode] = capture(text, /children:\[\w+,\w+,null,(\w+),\w+,null,\w+\]/g);
      return replaceOnce(text, children, children.replace(',' + mode + ',',
        ',(0,n.jsx)(codexReviewContext.Consumer,{children:layout=>layout?layout.utility(' +
        mode + ',' + mode + '?.type===' + picker + '):' + mode + '}),'));
    }
  },
  {
    hint:'552380', previous:'264708',
    find:'"data-tooltip-keyboard-navigation":',
    marker:'codex-ide-history-toolbar-tooltips',
    // Exclude standalone tooltip scripts embedded in preview assets.
    requires:['("Kkz8")', 'triggerRef:', 'contentRef:', '?.triggerRef.current'],
    edit(text) {
      // Tooltip content is portaled outside the toolbar, including New chat and Settings.
      const [content, context] = capture(text, /"data-tooltip-keyboard-navigation":([\w$]+)\?\.interactive\|\|void 0,/g);
      unique(text, context + '?.triggerRef.current');
      return replaceOnce(text, content, content +
        '/* codex-ide-history-toolbar-tooltips */"data-ide-toolbar-tooltip":' + context +
        '?.triggerRef.current?.closest?.("[data-ide-toolbar]")?"":void 0,');
    }
  },
  {
    hint:'414724', previous:'752753',
    find:'addFileDescriptorsAsMentions:',
    marker:'local-codex-file-drop-v1',
    requires:['n("PsLZ")', 'n("fo2r")', 'n("gPv1")', 'n("F9Qp")', 'n("vuOj")',
      'n("GaA7")', 'n("q77y")', 'isResponseInProgress:', 'isImageOrVoiceActive:'],
    edit(text, iconFile) {
      const [handler, events, editor, fallback] = capture(text, /,(\w+)\.o\("add-context-file",(\w+)\.view\.dom,(\w+)\);/g);
      const [, cwd] = capture(text, /,(\w+)="\/"===[\w$]+\|\|\w+\?null:\w+\.Ms\([\w$]+\)/g);
      text = replaceOnce(text, handler, ',useCodexFiles(' + [editor, cwd, events, fallback].join(',') + ');');
      const modern = text.includes('clientThreadId:i,open:p');
      // Place the summary against the input itself, below banners and queued turns.
      const [surface, slots] = capture(text, /children:\[\w+,\w+,(\w+)\.suggestions,\1\.body,\w+\]/g);
      text = replaceOnce(text, surface, surface.replace(slots + '.body',
        '(0,o.jsx)(codexReviewContext.Consumer,{children:layout=>layout?.summary??null}),' + slots + '.body'));
      const permission = modern ? 'function sa(e){let t,n,s,i,d,c=(0,a.c)(10)' :
        'function sJ(e){let t,n,r,i,l=(0,a.c)(7)';
      text = replaceOnce(text, permission, reviewContext('n("PsLZ")') + snippet('composer-drop.js') + '\n' + permission);
      const picker = modern ? '(0,o.jsx)(aD.V,{...n,clientThreadId:i,open:p})' : '(0,o.jsx)(aL.V,{...n,open:u})';
      text = replaceOnce(text, picker, '(0,o.jsxs)(o.Fragment,{children:[' + picker +
        ',(0,o.jsx)(codexReviewContext.Consumer,{children:layout=>layout?.modeSlot??null})]})');

      const [model] = capture(text, /function \w+\(e\)\{let [\w,]+g=\(0,a\.c\)\(37\),\{feedbackModel:f,fit:v,/g);
      const icon = 'const codexUsagePaths = ' + JSON.stringify(usagePaths(iconFile)) + ';\n';
      text = replaceOnce(text, model, icon + webviewMessages('quota') + snippet('usage.js') + '\n' + model);
      // Propagate response state independently of Codex's cached picker element.
      const [end, result] = capture(text, /\w+\[\d+\],(\w+)\}var \w+=n\("CSxw"\)/g);
      const [, input] = capture(text, /\{text\$:\w+,input:(\w+),attachmentRef:\w+\}=e/g);
      const [, status] = capture(text, /(\w+)=function\(\{area:e,view:t,status:n,projects:o,permissions:a,submit:\w+(?:,heading:\w+)?\}\)/g);
      const provider = '(0,o.jsx)(CodexUsageActive.Provider,{value:!!' + input + '.status.isResponseInProgress&&!' +
        input + '.status.isPersistentTurnSleeping&&!' + input + '.view.isQuestionOpen&&!' + status + '.isStopping,children:' + result + '})';
      text = replaceOnce(text, end, end.replace(',' + result + '}', ',' + provider + '}'));
      const [controls] = capture(text, /children:\[(\w+),u,m\]\}\),g\[30\]=\1,g\[31\]=u,g\[32\]=m/g);
      return replaceOnce(text, controls, controls.replace(',u,m]',
        ',u?(0,o.jsx)(CodexFastMode,{}):null,v&&u?(0,o.jsx)(CodexUsage,{}):null,u,m]'));
    }
  },
  {
    hint:'43646',
    find:'showAssistantMessageActionRow:',
    marker:'data-codex-turn-model',
    requires:['s=n("Kkz8")', 'assistantCopyText:', 'onAssistantFileLinkOpen:', 'onForkTurn:'],
    edit(text) {
      // Use the native trailing slot, after Fork and before the response time.
      const [, item, turn] = capture(text, /item:([\w$]+),initialReplySnapshot:[^,]+,renderAnswerReply:([\w$]+)\?/g);
      if (!text.includes('mcpTurn:' + turn + ',turn:')) throw Error('Cannot identify the response turn.');
      const anchor = 'showAssistantMessageActionRow:';
      const [component] = capture(text, /function [\w$]+\(e\)\{var [\w$,]+;let [\w$,]+=\(0,r\.c\)\(\d+\),\{continuationHistory:/g);
      text = replaceOnce(text, component, snippet('turn-model.js') + '\n' + component);
      return replaceOnce(text, anchor, 'trailingAssistantMessageActions:' + item +
        '.completed?codexTurnModelActions(' + turn + '):void 0,' + anchor);
    }
  },
  {
    hint: '613960',
    find: 'renderUsedSkillsDetails:',
    marker: 'data-codex-turn-fork',
    requires: [
      'forkDisabled:', 'n("ygO2")', 'n("OHeG")', 'n("bf6R")', 'l=n("i2sC")',
      'id:"codex.unifiedDiff.filesChanged"', 'id:"codex.unifiedDiff.editedFiles"', 'inProgressDiffSummary:'
    ],
    edit(text) {
      // Both the progress row and the completed file card use the same turn renderer.
      const [, diff] = capture(text, /function ([\w$]+)\(e\)\{let [\w$,]+=\(0,[\w$]+\.c\)\(\d+\),\{inProgressDiffSummary:/g);
      text = replaceOnce(text, '(e,t,n){n.d(t,{a:()=>' + diff + '});',
        '(e,t,n){n.d(t,{a:()=>codexHiddenTurnDiff});function codexHiddenTurnDiff(){return null}');
      const [actions, name] = capture(text, /function ([\w$]+)\(e\)\{let [\w$,]+=\(0,[\w$]+\.c\)\(\d+\),\{[^{}]{0,250},forkDisabled:[\w$]+,forkLabel:[\w$]+,isForking:[\w$]+,onFork:/g);
      return replaceOnce(text, actions, replaceOnce(snippet('fork.js'), 'CODEX_TURN_ACTIONS', name) +
        actions.replace('function ' + name, 'function localOriginalTurnActions'));
    }
  },
  {
    hint: '290654', previous:'781686',
    find: 'sentAtMs:',
    marker: 'data-chat-relative-time',
    // Automation history also contains SentTime. Only patch chat messages.
    requires: ['id:"codex.userMessage.', 's=n("Kkz8")', 'n("on57")', 'nowMs:', 'weekdayFormat:', '?.SentTime'],
    edit(text) {
      const [component, name] = capture(text, /function ([\w$]+)\(e\)\{let [\w$,]+=\(0,[\w$]+\.c\)\(\d+\),\{className:[\w$]+,sentAtMs:[\w$]+,nowMs:[\w$]+,weekdayFormat:/g);
      return replaceOnce(text, component, replaceOnce(snippet('relative-time.js'), 'CODEX_SENT_TIME', name) +
        component.replace('function ' + name, 'function originalSentTime'));
    }
  },
  {
    hint:'563505', previous:'388825',
    find:'"min-w-[26px]",',
    marker:'data-codex-quick-delete',
    requires:['l=n("cuHO")', 'u=n("fo2r")', 'd=n("PsLZ")', 'n("OWtl")', 'n("bf6R")', 'n("ILBz")',
      'useStableTrailingRail:', 'isCodexCloudTask:', 'additionalHoverActionCount:'],
    edit(text, iconFile, menuFile, deleteFile) {
      // Use the same module as the native lazy loader on both routes.
      const [lazy, header] = capture(text, /Z=u\._\(async\(\)=>\(await n\.e\(\d+\)\.then\(\(\)=>n\("(\w+)"\)\)\)\.Header/g);
      text = replaceOnce(text, lazy, 'Z=function CodexHomeHeader(props){\n' +
        '    const [Header]=n("PsLZ").useState(()=>n.m?.' + header + '?n("' + header + '").Header:LazyHeader);\n' +
        '    return (0,r.jsx)(Header,props);\n},LazyHeader=' + lazy.slice(2));
      const chunk = chunkId(deleteFile);
      const [, moduleId] = capture(fs.readFileSync(deleteFile, 'utf8'),
        /(\w+)\(e,t,a\)\{a\.d\(t,\{ConfirmThreadDeletion:/g);
      const [row] = capture(text, /function \w+\(e\)\{let [\w,]+x=\(0,a\.c\)\(39\),\{onArchive:/g);
      const quickDelete = replaceOnce(snippet('quick-delete.js'), 'HISTORY_DELETE_CHUNK', chunk)
        .replaceAll('HISTORY_DELETE_MODULE', JSON.stringify(moduleId));
      text = replaceOnce(text, row, webviewMessages('history') + quickDelete + '\n' + row);

      // The row and the action rail are separate compiled components. Keep
      // their bindings together so a layout change cannot mix the two builds.
      const modern = text.includes('onArchiveRequest:td,hoverCardAlign:rC');
      const [id, disabled, cloud, custom, request] = modern ?
        ['ej','e6','ti','e.renderActions','td'] : ['eW','tJ','ri','tu','eZ'];
      const [confirm, set, open, toggle, canArchive, archive, primary, count, intl, active, meta, rail] = modern ?
        ['nv','ny','n_','nw','nH','nE','tg','nB','nr','nU','rm','eg'] :
        ['nE','nA','nj','nP','n$','nF','tx','n1','np','nQ','rh','ec'];
      for (const token of ['conversationId:' + id, 'disabled:' + disabled, 'isCodexCloudTask:' + cloud, 'renderActions:' + custom,
        '[' + open + ',' + toggle + ']=(0,d.useState)(!1)', count + '=(void 0===']) {
        if (!text.includes(token)) throw Error('Missing Codex row binding: ' + token);
      }
      const prop = 'onArchiveRequest:' + request + ',';
      text = replaceOnce(text, prop, prop + 'historyMenu:e.historyMenu,quickDeleteId:null==' +
        custom + '&&!' + disabled + '&&!' + cloud + '?' + id + ':null,');
      // Store true for archive, or a request bound to the chosen thread for delete.
      const state = '[' + confirm + ',' + set + ']=(0,d.useState)(!1)';
      text = replaceOnce(text, state, '[confirmation,' + set + ']=(0,d.useState)(!1),' + confirm + '=!!confirmation');
      const label = modern ? 'let rI=eb,rk=nb' : 'let rH=eM,rF=nR';
      text = replaceOnce(text, label, label.replace('=', '=' + active + '?historyConfirmLabel(' + intl + ',confirmation):'));
      const [boundary] = capture(text, /"data-codex-escape-boundary":\w+,ref:/g);
      // Keep Escape from reaching the native row's cancellation handler.
      text = replaceOnce(text, boundary, '...e.historyMenu&&' + active +
        '&&{"data-ide-history-confirming":"",onMouseLeave:()=>' + set + '(!1),' +
        'onKeyDownCapture:event=>{if(event.key==="Escape")event.stopPropagation()}},' + boundary);
      const [button] = capture(text, /autoFocus:!0,"aria-describedby":\w+,size:"3xs",color:"danger",variant:"soft"/g);
      text = replaceOnce(text, button, '"data-ide-history-confirm":"",' +
        button.replace('"danger"', 'confirmation?.target?"danger":"secondary"'));
      const run = set + '(!1),' + archive + '?.()';
      text = replaceOnce(text, run, run.replace(',', ',confirmation?.target?confirmation.confirm():'));
      const slot = modern ? 'rm&&"min-w-[26px]",ey),' : 'rS&&"min-w-[26px]",eb),';
      text = replaceOnce(text, slot, slot + '...e.historyMenu&&' + meta +
        '&&{"data-ide-history-space":' + open + '?"open":"idle","data-ide-history-working":' +
        'e.statusState?.type==="loading"?"":void 0,style:{"--ide-action-count":' + count + '}},');
      const end = modern ? 'w=x[38],w}function eu(e)' : 'w=x[38],w}function es(e)';
      text = replaceOnce(text, end, end.replace(',w}', ',historyActions(w,e.quickDelete,e.historyMenu,e.hideArchive)}'));
      const actions = modern ? 'let rr=eg,ra=' : 'let n9=ec;';
      const current = modern ? 'rr' : 'n9';
      const args = ['e', rail, primary, canArchive, 'confirmation', set, '[' + open + ',' + toggle + ']'];
      return replaceOnce(text, actions, 'let [' + current + ',extraHistoryActions]=historyRail(' +
        args.join(',') + ');' + count + '+=extraHistoryActions;' + (modern ? 'let ra=' : ''));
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
  const hints = new Set(sources.flatMap(r => [r.hint, r.previous]).filter(Boolean));
  const preferred = names.filter(name => hints.has(name.split('.')[0]));
  function scan(files, wanted) {
    for (const name of files) {
      const file = path.join(dir, name);
      const bytes = fs.readFileSync(file);
      for (const recipe of wanted) {
        if (!(recipe.marker && bytes.includes(recipe.marker)) &&
            (!bytes.includes(recipe.find) || recipe.requires?.some(token => !bytes.includes(token)) ||
              (recipe.matches && !recipe.matches(bytes)))) continue;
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
