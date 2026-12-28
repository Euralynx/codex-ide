// One lightweight tab list per Codex webview. Conversation state stays with
// the Codex router, including ongoing turns and per-thread composer drafts.
const ideTabStore = Symbol.for('codex-ide.chat-tabs');
const ideToolbarCss = `
  :root {--ide-toolbar-height:29px}
  [data-ide-chat-header] {height:var(--ide-toolbar-height); flex:none}
  [data-ide-chat-header] > div:nth-child(2) {display:none}
  [data-ide-toolbar] {
    --ide-tab-surface:var(--vscode-sideBar-background, var(--vscode-editor-background, Canvas));
    --ide-tab-line:var(--vscode-contrastBorder, var(--vscode-panel-border, #8885));
    position:fixed; inset:0 0 auto; height:var(--ide-toolbar-height); z-index:42; box-sizing:border-box;
    display:flex; align-items:center; gap:3px; min-width:0; padding:0 4px 0 0;
    color:var(--vscode-foreground, CanvasText);
    background:var(--ide-tab-surface);
    box-shadow:inset 0 -1px var(--ide-tab-line);
    -webkit-app-region:no-drag;
  }
  [data-ide-tabs] {
    min-width:0; height:100%; display:flex; align-items:flex-end; flex:1;
    padding-right:6px; scroll-padding-right:6px;
    overflow-x:auto; scrollbar-width:none; overscroll-behavior-x:contain;
  }
  [data-ide-tab] {
    position:relative; flex:0 1 auto; min-width:min(100%,74px); max-width:164px; height:27px;
    display:flex; align-items:center; color:var(--vscode-tab-inactiveForeground,var(--vscode-descriptionForeground,#999));
  }
  [data-ide-tab]:is(:hover,:has([aria-selected=true])) {color:var(--vscode-tab-activeForeground,inherit)}
  /* Continue the editor-style outline into the baseline without changing the tab fill. */
  [data-ide-tab] [aria-selected=true]::before {
    content:""; position:absolute; inset:0 0 6px; pointer-events:none;
    border:1px solid var(--ide-tab-line); border-bottom:0; border-radius:6px 6px 0 0;
  }
  [data-ide-tab]:first-child [aria-selected=true]::before {border-left:0; border-top-left-radius:0}
  [data-ide-tab] [aria-selected=true]::after {
    content:""; position:absolute; inset:auto -5px 0; height:1px; pointer-events:none;
    background:var(--ide-tab-surface);
  }
  [data-ide-tab]:has([aria-selected=true]):not(:first-child)::before,
  [data-ide-tab]:has([aria-selected=true])::after {
    content:""; position:absolute; bottom:0; z-index:1; pointer-events:none;
    width:6px; height:6px; box-sizing:border-box; border-bottom:1px solid var(--ide-tab-line);
  }
  [data-ide-tab]:has([aria-selected=true])::before {
    right:calc(100% - 1px); border-right:1px solid var(--ide-tab-line); border-bottom-right-radius:6px;
  }
  [data-ide-tab]:has([aria-selected=true])::after {
    left:calc(100% - 1px); border-left:1px solid var(--ide-tab-line); border-bottom-left-radius:6px;
  }
  [data-ide-tab] button {cursor:pointer; display:flex; align-items:center; color:inherit; background:transparent; height:100%; border-radius:3px}
  [data-ide-tab] button:focus-visible {outline:1px solid var(--vscode-focusBorder,#488bdf); outline-offset:-1px}
  [data-ide-tab] [role=tab] {position:static; min-width:0; flex:1; padding:0 3px 0 10px; gap:4px; font-size:var(--vscode-font-size,13px)}
  [data-ide-tab] [role=tab] span {overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
  [data-ide-tab] [data-ide-close] {flex:none; opacity:0; width:18px; height:18px; margin-right:2px; justify-content:center}
  [data-ide-tab]:is(:hover,:focus-within,:has([aria-selected=true])) [data-ide-close] {opacity:.75}
  [data-ide-tab] [data-ide-close]:hover {background:var(--vscode-toolbar-hoverBackground,#8883); opacity:1}
  [data-ide-close] svg {width:13px; height:13px}
  [data-ide-tab] i {width:7px; height:7px; flex:none; border-radius:50%; background:var(--vscode-progressBar-background,#55aaff)}
  [data-ide-tools] {flex:none; display:flex; align-items:center; gap:2px}
  [data-ide-tools] > div {gap:2px}
  [data-ide-tools] [aria-expanded=true]:not([data-ide-history-toggle]) {background:var(--vscode-toolbar-activeBackground,#8883)}
  [data-ide-toolbar-tooltip] {
    --tooltip-text-color:var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground, CanvasText));
    --tooltip-line-height:19px;
    color:var(--tooltip-text-color);
    background:var(--vscode-editorHoverWidget-background, var(--vscode-editor-background, Canvas));
    border:1px solid var(--vscode-editorHoverWidget-border, var(--vscode-panel-border, #8885));
    border-radius:var(--vscode-cornerRadius-large, 5px);
    box-shadow:var(--vscode-shadow-lg, 0 2px 8px var(--vscode-widget-shadow, #0003));
    font:400 13px/19px var(--vscode-font-family, system-ui);
    padding:4px 8px; letter-spacing:normal; text-align:start; overflow-wrap:anywhere;
  }
  [data-ide-toolbar-tooltip] kbd {background:transparent; padding:0; font:inherit}
  @media (max-width:380px) {
    [data-ide-toolbar] {padding-right:3px; gap:1px}
    [data-ide-tools], [data-ide-tools] div {gap:0}
  }
`;

function toolbarTooltip(content, button) {
  return historyElement(n('i2sC').m, {content, side:'bottom'}, button);
}

// Home and thread headers can mount separately during navigation. Both must
// read the latest list, including closes that happened before the next render.
function createTabStore(initialKey) {
  let state = {ids:[], selected:null, closing:[]};
  const listeners = new Set();
  return {
    initialKey, startup:'waiting',
    get:() => state,
    subscribe(notify) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    set(next) {
      state = next;
      for (const notify of listeners) notify();
    }
  };
}

function CodexChatTabs({title, tasks, titles, busy}) {
  const R = historyReact, el = historyElement;
  const signals = n('fo2r'), scope = signals.g(n('OWtl').u);
  const newChat = n('Q8aV').p();
  const intl = n('Wm8S').w();
  const active = d.Sq('/local/:conversationId')?.params?.conversationId ?? '';
  const {pathname, state, key} = d.YW();
  const {isFetching} = n('u0fC').H();
  const draft = ideText(intl, 'newChat', 'codex.taskRow.title');
  const closeLabel = ideText(intl, 'closeTab');
  const store = window[ideTabStore] ??= createTabStore(key);
  const tabs = R.useSyncExternalStore(store.subscribe, store.get);
  const strip = R.useRef(null);
  const chats = R.useMemo(() => tasks.flatMap(item => item.conversation ? [item.conversation] : []), [tasks]);
  // The home route mounts before history arrives. A requested draft or a
  // direct link to a thread takes precedence over automatic navigation.
  const restoring = store.startup !== 'done' && store.initialKey === key && !active && pathname === '/' &&
    state?.focusComposerNonce == null && !state?.prefillPrompt && !state?.prefillComposerDraft;
  const latest = chats[0];
  R.useEffect(() => {
    if (!restoring || store.startup !== 'waiting') return;
    if (!isFetching && latest?.conversationId) {
      // The home and thread headers share this flag across remounts.
      store.startup = 'opening';
      if (n('E8Sp').B(scope, latest.conversationId, latest.hostId) !== false) return;
    }
    function startDraft(event) {
      if (!event.target.closest?.('[data-codex-composer-root]')) return;
      store.startup = 'done';
      store.set({...store.get()});
    }
    document.addEventListener('input', startDraft, true);
    return () => document.removeEventListener('input', startDraft, true);
  }, [restoring, isFetching, latest, scope, store]);
  // A route can still point at a closed tab while its neighbor loads. Ignore
  // only those in-flight routes, so a later visit from history opens it again.
  const leaving = tabs.closing.includes(active) && active !== tabs.selected;
  const selectedId = leaving ? tabs.selected : active;
  const visible = R.useMemo(() => {
    if (restoring) return [];
    const recent = chats.map(chat => chat.conversationId);
    const next = tabs.ids.filter(id => id === selectedId || (id && (!recent.length || recent.includes(id))));
    if (!next.includes(selectedId)) next.push(selectedId);
    return next;
  }, [restoring, selectedId, chats, tabs]);
  R.useLayoutEffect(() => {
    if (restoring || store.get() !== tabs) return;
    store.startup = 'done';
    if (selectedId !== tabs.selected || (!leaving && tabs.closing.length) ||
        visible.length !== tabs.ids.length || visible.some((id, i) => id !== tabs.ids[i])) {
      store.set({ids:visible, selected:selectedId, closing:leaving ? tabs.closing : []});
    }
  }, [restoring, visible, store, tabs, selectedId, leaving]);

  const keys = R.useMemo(() => visible.filter(Boolean).map(threadId => ({
    hostId:chats.find(chat => chat.conversationId === threadId)?.hostId ?? 'local', threadId
  })), [visible, chats]);
  const names = signals._(titles, keys);
  const running = signals._(busy, keys);
  R.useLayoutEffect(() => {
    const node = strip.current;
    const reveal = () => node.querySelector('[aria-selected=true]')?.parentElement.scrollIntoView({block:'nearest',inline:'nearest'});
    const resize = new ResizeObserver(reveal);
    resize.observe(node);
    reveal();
    return () => resize.disconnect();
  }, [selectedId, visible.length]);
  R.useEffect(() => {
    const node = strip.current;
    function wheel(event) {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || node.scrollWidth <= node.clientWidth) return;
      event.preventDefault();
      node.scrollLeft += event.deltaY;
    }
    node.addEventListener('wheel',wheel,{passive:false});
    return () => node.removeEventListener('wheel',wheel);
  }, []);

  function visit(id) {
    if (!id) return newChat();
    const chat = chats.find(chat => chat.conversationId === id);
    return n('E8Sp').B(scope, id, chat?.hostId);
  }
  function close(id) {
    const current = store.get();
    const index = current.ids.indexOf(id);
    if (index < 0 || (!id && current.ids.length === 1)) return;
    const ids = current.ids.filter(key => key !== id);
    if (id !== current.selected) {
      store.set({...current, ids});
      return;
    }
    if (!ids.length) ids.push('');
    const selected = ids[Math.min(index, ids.length - 1)];
    const next = {ids, selected, closing:[...current.closing, id]};
    store.set(next);
    if (visit(selected) === false && store.get() === next) store.set(current);
  }
  function keydown(event, id, index) {
    if (event.key === 'Delete' && (id || visible.length > 1)) { event.preventDefault(); close(id); return; }
    const next = {ArrowLeft:index-1, ArrowRight:index+1, Home:0, End:visible.length-1}[event.key];
    if (next == null) return;
    event.preventDefault();
    event.stopPropagation();
    const target = (next+visible.length)%visible.length;
    strip.current.querySelectorAll('[role=tab]')[target]?.focus();
    visit(visible[target]);
  }
  return el('div', {ref:strip, role:'tablist', 'data-ide-tabs':'', 'aria-label':ideText(intl, 'chatTabs')},
    visible.map((id,index) => {
      const selected = id === selectedId;
      const name = id ? (id === active && typeof title === 'string' && title) ||
        names.find(item => item.threadId === id)?.title ||
        chats.find(chat => chat.conversationId === id)?.title || '…' : draft;
      return el('div', {key:id || 'draft', 'data-ide-tab':'',
        onMouseDown(event) { if (event.button === 1) event.preventDefault(); },
        onAuxClick(event) { if (event.button === 1 && (id || visible.length > 1)) { event.preventDefault(); close(id); } }},
        toolbarTooltip(name, el('button', {type:'button',role:'tab','aria-selected':selected,tabIndex:selected?0:-1,
          onClick:() => !selected && visit(id), onKeyDown:event => keydown(event,id,index)},
          running.some(item => item.threadId === id) && el('i',{'aria-label':ideText(intl, 'inProgress')}),
          el('span',null,name))),
        (id || visible.length > 1) && toolbarTooltip(closeLabel,
          el('button',{type:'button', 'data-ide-close':'',
            'aria-label':closeLabel+' '+name, onClick:() => close(id)},historyIcon('close'))));
    }));
}

function CodexToolbar({fallback, actions, ...tabs}) {
  const R = historyReact, el = historyElement;
  const editor = n('GCVk').U != null;
  R.useLayoutEffect(() => {
    if (editor) return;
    const bridge = n('TL6G').O;
    bridge.dispatchMessage('codex-ide-toolbar',{ready:true});
    return () => bridge.dispatchMessage('codex-ide-toolbar',{ready:false});
  }, [editor]);
  return n('vuOj').createPortal(el('div',{'data-ide-toolbar':''},
    el('style',null,ideToolbarCss),
    editor ? fallback : el(CodexChatTabs,tabs),
    el('div',{'data-ide-tools':''}, actions, el(CodexHistory))
  ),document.body);
}
