// The home page and the thread page load separate copies of the Codex header.
// Share only the dock preference inside this webview, never between editor tabs.
const historyDock = Symbol.for('codex-ide.history.dock');
const historyReact = n('PsLZ');
const historyElement = historyReact.createElement;
const historyPlus = n.m?.aWGm ? n('aWGm').f : undefined;
const historyCss = `
  [data-ide-history] {
    --rail-border:var(--vscode-sideBar-border, var(--vscode-panel-border, #8883));
    position:fixed; inset:var(--ide-toolbar-height) 0 0 auto; width:min(284px, 88vw); z-index:41;
    display:flex; flex-direction:column; min-height:0; padding:5px 7px 6px;
    background:var(--vscode-sideBar-background, var(--vscode-editor-background, Canvas));
    color:var(--vscode-sideBar-foreground, var(--vscode-foreground, CanvasText));
    border-left:1px solid var(--rail-border); box-sizing:border-box;
    box-shadow:-6px 0 24px #0002;
  }
  [data-ide-history-shade] {position:fixed; inset:var(--ide-toolbar-height) 0 0; background:#0004; z-index:40}
  [data-ide-history] button { -webkit-app-region:no-drag }
  [data-ide-history] > div {width:100%; min-height:0; flex:1; max-height:none}
  [data-ide-history] > div > div:first-child {padding:0 2px 4px}
  [data-ide-history] > div > div:last-child {min-height:0; max-height:none; flex:1; overflow-y:auto; overscroll-behavior:contain}
  [data-ide-history-menu] {display:inline-flex; align-items:center; width:20px; height:20px}
  [data-ide-history-menu] button {width:20px; height:20px; padding:0}
  [data-ide-history-actions]:has([aria-expanded=true]) {opacity:1; pointer-events:auto}
  /* Keep the title clear of the absolute buttons when focus moves into the menu. */
  [data-ide-history] .group:is(:hover,:focus-visible,:has(:focus-visible)) [data-ide-history-space],
  [data-ide-history] [data-ide-history-space=open] {
    min-width:calc(var(--ide-action-count) * (max(20px, var(--control-size-4xs, 1.25rem)) + 4px) + 8px);
  }
  /* Keep the same native status animation running beside the overflow menu. */
  [data-ide-history] .group:is(:hover,:focus-visible,:has(:focus-visible)) [data-ide-history-working] > span,
  [data-ide-history] [data-ide-history-space=open][data-ide-history-working] > span {
    display:flex;
    margin-inline-end:24px;
  }
  [data-ide-history-toggle] {
    display:grid; place-items:center; flex:none; width:24px; height:24px; padding:0;
    background:transparent; border:0; color:inherit; cursor:pointer; -webkit-app-region:no-drag;
  }
  [data-ide-history-toggle]:focus-visible {outline:1px solid var(--vscode-focusBorder,#488bdf); outline-offset:-1px}
  @media (width < 640px) and (prefers-reduced-motion:no-preference) {
    [data-ide-history] {animation:ideHistoryOpen 150ms ease-out}
    @keyframes ideHistoryOpen {from {transform:translateX(100%)} to {transform:translateX(0)}}
  }
  @media (hover:none) { [data-ide-history-actions] {opacity:1; pointer-events:auto} }
  @media (min-width:640px) {
    body:has(> [data-ide-history]) {--ide-chat-rail:clamp(224px, 30vw, 284px)}
    body:has(> [data-ide-history]) > #root {width:calc(100% - var(--ide-chat-rail))}
    [data-ide-history] {width:var(--ide-chat-rail); box-shadow:none; z-index:5}
    [data-ide-history-shade] {display:none}
  }
`;

function historyIcon(name, open = false) {
  const el = historyElement;
  if (name === 'sidebar') {
    // Cut out the right pane only when the sidebar is closed.
    const frame = 'M3.5 1h9A2.5 2.5 0 0 1 15 3.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 1 12.5v-9A2.5 2.5 0 0 1 3.5 1Z';
    const left = 'M3.5 2H9v12H3.5A1.5 1.5 0 0 1 2 12.5v-9A1.5 1.5 0 0 1 3.5 2Z';
    const right = 'M10 2h2.5A1.5 1.5 0 0 1 14 3.5v9a1.5 1.5 0 0 1-1.5 1.5H10Z';
    return el('svg', {width:16,height:16,viewBox:'0 0 16 16',fill:'currentColor','aria-hidden':true},
      el('path',{fillRule:'evenodd',d:frame + left + (open ? '' : right)}));
  }
  return el('svg', {width:16,height:16,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor',
    strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true}, el('path',{d:name === 'folder'
      ? 'M1.5 5.5V4A1.5 1.5 0 0 1 3 2.5h3l2 2h5A1.5 1.5 0 0 1 14.5 6v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12Z'
      : 'M3.5 3.5l9 9m0-9-9 9'}));
}

// Home loads the thread overflow menu separately. Share its module, but bind
// each menu to its own row, including when the selected thread changes.
const HistoryMenuContext = historyReact.createContext(null);
let historyOverflow;
function loadHistoryOverflow() {
  return historyOverflow ??= (async () => {
    if (!n.m?.ZbbI) await n.e(HISTORY_MENU_CHUNK);
    return n('ZbbI').K;
  })().catch(error => {
    console.error('Codex IDE history menu', error);
    historyOverflow = undefined;
    return null;
  });
}

function historyItems(items, intl, cwd) {
  const result = [];
  for (const item of items) {
    if (item.id === 'archive-thread') continue;
    if (item.id === 'rename-thread') {
      result.push({
        id:'open-workspace', icon:historyIcon('folder'),
        message:{id:'codexExplorerMenu.tabs.openWorkspace', defaultMessage:ideText(intl, 'openWorkspace')},
        enabled:!!cwd, selectAfterClose:true,
        onSelect:() => n('TL6G').O.dispatchMessage('codex-ide-open-workspace', {cwd})
      });
    }
    if (item.type === 'separator' && (!result.length || result.at(-1).type === 'separator')) continue;
    result.push(item);
  }
  if (result.at(-1)?.type === 'separator') result.pop();
  return result;
}

function CodexHistoryMenu({historyMenuState}) {
  const R = historyReact, el = historyElement;
  const row = R.useContext(HistoryMenuContext);
  const intl = n('Wm8S').w();
  const scope = n('fo2r').g(n('OWtl').u);
  const {Menu, chat} = row;
  const {conversationId, hostId} = chat;
  const target = {hostId, threadId:conversationId};
  const title = scope.get(n('m22M').h, target) ?? chat.title;
  const cwd = scope.get(n('Biv6').C9, target)?.cwd ?? chat.cwd;
  const local = (hostId ?? 'local') === 'local' && typeof cwd === 'string' && /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(cwd);
  const stop = event => event.stopPropagation();
  return el('span', {'data-ide-history-menu':'', onPointerDown:stop, onClick:stop,
    onMouseDown:stop, onDoubleClick:stop, onKeyDown:stop},
    Menu && el(Menu, {
      conversationId, hostId, title, cwd, canPin:false, windowShortcuts:false,
      dropdownAlign:'end', historyItems:items => historyItems(items, intl, local ? cwd : undefined), historyMenuState
    }));
}

function CodexHistoryRow({chat, ...props}) {
  const R = historyReact, el = historyElement;
  const rowRef = R.useRef(null);
  const [Menu, setMenu] = R.useState(null);
  // Let the native row paint hover and selection once, and mount its menu on demand.
  R.useLayoutEffect(() => {
    const node = rowRef.current;
    if (!node || Menu) return;
    const prepare = () => loadHistoryOverflow().then(component => setMenu(() => component));
    node.addEventListener('pointerenter', prepare);
    node.addEventListener('focusin', prepare);
    if (node.matches(':hover,:focus-within')) prepare();
    return () => {
      node.removeEventListener('pointerenter', prepare);
      node.removeEventListener('focusin', prepare);
    };
  }, [Menu]);
  return el(HistoryMenuContext.Provider, {value:{Menu, chat}},
    el(HISTORY_ROW, {...props, rowRef, historyMenu:CodexHistoryMenu}));
}

function CodexHistory() {
  const R = historyReact, el = historyElement;
  const intl = n('Wm8S').w();
  const {data} = n('u0fC').H();
  const label = ideText(intl, 'chatHistory', 'codex.recentTasksMenu.tooltip');
  const [wide, setWide] = R.useState(() => window.matchMedia('(min-width:640px)').matches);
  const [dock, setDock] = R.useState(() => window[historyDock] ?? true);
  const [drawer, setDrawer] = R.useState(false);
  const open = wide ? dock : drawer;
  const panel = R.useRef(null);
  R.useEffect(() => { if (open) void loadHistoryOverflow(); }, [open]);
  const show = R.useCallback(value => {
    if (wide) {
      window[historyDock] = value;
      setDock(value);
    } else setDrawer(value);
  }, [wide]);
  const selected = R.useCallback(() => setDrawer(false), []);
  R.useEffect(() => {
    const mq = window.matchMedia('(min-width:640px)');
    const resize = () => { setWide(mq.matches); setDrawer(false); };
    const reveal = () => {
      show(true);
      requestAnimationFrame(() => panel.current?.querySelector('input')?.focus());
    };
    mq.addEventListener('change', resize);
    window.addEventListener('open-recent-tasks-menu', reveal);
    return () => {
      mq.removeEventListener('change', resize);
      window.removeEventListener('open-recent-tasks-menu', reveal);
    };
  }, [show]);
  R.useLayoutEffect(() => {
    if (wide || !drawer) return;
    const previous = document.activeElement;
    const root = document.getElementById('root');
    if (!root) return;
    const inert = root.inert;
    root.inert = true;
    panel.current?.querySelector('input')?.focus();
    return () => {
      root.inert = inert;
      if (previous?.isConnected) previous.focus({preventScroll:true});
    };
  }, [wide, drawer]);

  return el(R.Fragment, null,
    el('style', null, historyCss),
    toolbarTooltip(label, el('button', {type:'button', 'aria-label':label, onClick:() => show(!open),
      'data-ide-history-toggle':'', 'aria-expanded':open, 'aria-controls':open ? 'ide-history' : undefined
    }, historyIcon('sidebar', open))),
    open && n('vuOj').createPortal(el(R.Fragment, null,
      !wide && el('div', {'data-ide-history-shade':'', onClick:selected}),
      el('aside', {ref:panel, id:'ide-history', 'data-ide-history':'', 'aria-label':label,
        role:wide ? 'complementary' : 'dialog', 'aria-modal':wide ? undefined : true,
        onKeyDown(event) {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.stopPropagation();
            show(false);
          }
        }
      },
      el(ed, {localConversations:data ?? [], onClose:selected, autoFocusSearch:false}))
    ), document.body));
}
