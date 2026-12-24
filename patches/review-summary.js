function CodexReviewLayout({threadId, children}) {
  const el = d.createElement;
  const [host, setHost] = d.useState(null);
  const layout = d.useMemo(() => ({
    summary:threadId ? el(CodexReviewSummary, {key:threadId, threadId}) : null,
    modeSlot:el('span', {ref:setHost, className:'contents', 'data-ide-run-location':''}),
    utility(control, isMode) {
      // Keep the original picker in place when permissions are unavailable.
      return isMode && host ? n('vuOj').createPortal(control, host) : control;
    }
  }), [host, threadId]);
  return el(codexReviewContext.Provider, {value:layout}, children);
}

const codexReviewCss = `
  .codex-ide-review-summary {
    container-type:inline-size; flex:none; margin:0; padding:1px 4px; min-width:0;
    color:var(--vscode-foreground); font:12px/18px var(--vscode-font-family);
    border:1px solid var(--vscode-contrastBorder,var(--vscode-panel-border,#8885));
    border-bottom:0; border-radius:10px 10px 0 0; font-variant-numeric:tabular-nums;
  }
  .codex-ide-review-summary ~ [data-composer-surface-variant],
  .codex-ide-review-summary ~ * [data-composer-surface-variant] {
    border-top-left-radius:0!important; border-top-right-radius:0!important;
  }
  .codex-ide-review-summary .review-row {
    display:flex; align-items:center; gap:3px; min-height:24px;
  }
  .codex-ide-review-summary button {
    display:flex; align-items:center; gap:5px; padding:1px 5px; flex:none;
    font:inherit; color:inherit; background:transparent; border:0; border-radius:4px;
    text-align:left; white-space:nowrap;
  }
  .codex-ide-review-summary .review-main {flex:1; min-width:0}
  .codex-ide-review-summary svg {flex:none}
  .codex-ide-review-summary .review-action svg {display:none}
  .codex-ide-review-summary .review-action {font-size:11px; color:#fff}
  .codex-ide-review-summary .review-action:disabled {opacity:.55}
  .codex-ide-review-summary .review-keep {background:#197344}
  .codex-ide-review-summary .review-undo {background:#b23740}
  @container (max-width:345px) {
    .codex-ide-review-summary .review-action span {display:none}
    .codex-ide-review-summary .review-action svg {display:block}
    .codex-ide-review-summary .review-action {padding:3px 6px}
  }
  .codex-ide-review-summary button:enabled {cursor:pointer}
  .codex-ide-review-summary button:focus-visible {outline:1px solid var(--vscode-focusBorder)}
  .codex-ide-review-summary button[aria-expanded] {font-weight:500}
  .codex-ide-review-summary button[aria-expanded=true] svg {transform:rotate(180deg)}
  .codex-ide-review-summary .review-files + .review-row {border-top:1px solid var(--vscode-panel-border,#8884)}
  .codex-ide-review-summary [role=status] {color:var(--vscode-errorForeground); padding:2px 5px}
  .codex-ide-review-summary .review-name, .codex-ide-review-summary .review-dir {
    overflow:hidden; text-overflow:ellipsis;
  }
  .codex-ide-review-summary .review-dir {flex:1; color:var(--vscode-descriptionForeground)}
  .codex-ide-review-summary .review-added {margin-left:auto; color:var(--vscode-gitDecoration-addedResourceForeground,#62b36c)}
  .codex-ide-review-summary .review-removed {color:var(--vscode-gitDecoration-deletedResourceForeground,#ed7878)}
`;

function CodexReviewSummary({threadId}) {
  const el = d.createElement, intl = c.w();
  const [{files, revision, busy, failed}, setReview] = d.useState({files:[]});
  const [expanded, setExpanded] = d.useState(false);
  const bridge = n('TL6G').O;
  // A resumed chat can belong to another folder than the current VS Code window.
  const target = d.useMemo(() => ({hostId:'local', threadId}), [threadId]);
  const read = n('fo2r')._, turns = n('tQme');
  const cwd = read(n('Biv6').C9, target)?.cwd;
  const latest = read(turns.q, target)?.at(-1);
  const turn = read(turns.A, latest ?? null);
  const turnId = turn?.turnId, turnCwd = turn?.params?.cwd;
  // A follow-up changes the turn, not the chat. Keep receiving summaries
  // while Codex swaps the optimistic turn for the server's turn ID.
  d.useLayoutEffect(() => {
    const unsubscribe = bridge.subscribe('codex-ide-summary', msg => {
      if (msg.threadId === threadId) setReview(msg);
    });
    return () => {
      unsubscribe();
      bridge.dispatchMessage('codex-ide-review', {threadId:threadId ?? '', detach:true});
    };
  }, [threadId, bridge]);
  d.useLayoutEffect(() => {
    const update = () => bridge.dispatchMessage('codex-ide-review', {threadId, cwd, turnId, turnCwd});
    window.addEventListener('focus', update);
    update();
    return () => window.removeEventListener('focus', update);
  }, [threadId, bridge, cwd, turnId, turnCwd]);

  if (!files.length) return null;
  const title = ideText(intl, files.length === 1 ? 'file' : 'files').replace('{count}', files.length);
  function actions(path) {
    return ['undo', 'keep'].map(action => {
      const label = ideText(intl, action + 'All');
      return el('button', {key:action, type:'button', className:'review-action review-' + action,
        disabled:busy, 'aria-label':label + ' · ' + (path ?? title),
        onClick:() => bridge.dispatchMessage('codex-ide-review', {threadId, path, action, revision})},
        el('svg', {width:14, height:14, viewBox:'0 0 16 16', 'aria-hidden':true},
          el('path', {d:action === 'keep' ? 'M2.5 8l3.5 3.5L13.5 4' : 'M6 3L2 7l4 4M2 7h7a4 4 0 010 8',
            stroke:'currentColor', strokeWidth:1.5, strokeLinecap:'round', strokeLinejoin:'round', fill:'none'})),
        el('span', null, label));
    });
  }
  const counts = (added, removed) => [
    el('span', {className:'review-added'}, '+' + added),
    el('span', {className:'review-removed'}, '−' + removed)
  ];
  let added = 0, removed = 0;
  for (const file of files) { added += file.added; removed += file.removed; }
  return el('section', {className:'codex-ide-review-summary', 'aria-busy':!!busy},
    el('style', null, codexReviewCss),
    failed && el('div', {role:'status'}, ideText(intl, 'failed')),
    expanded && el('div', {className:'review-files'},
      files.map(({path, added, removed, deleted}) => {
        const slash = path.lastIndexOf('/');
        return el('div', {key:path, className:'review-row'},
          el('button', {type:'button', className:'review-main', 'aria-label':path + ' +' + added + ' −' + removed, disabled:deleted,
            onClick:() => bridge.dispatchMessage('codex-ide-review', {threadId, path, revision})},
            el('span', {className:'review-name'}, path.slice(slash + 1)),
            el('span', {className:'review-dir'}, path.substring(0, slash)),
            ...counts(added, removed)), ...actions(path));
      })),
    el('div', {className:'review-row'},
      el('button', {type:'button', className:'review-main', 'aria-expanded':expanded, onClick:() => setExpanded(!expanded)},
        el('svg', {width:12, height:12, viewBox:'0 0 12 12', 'aria-hidden':true},
          el('path', {d:'M2 8l4-4 4 4', fill:'none', stroke:'currentColor', strokeWidth:1.3})),
        el('span', {className:'review-name'}, title), ...counts(added, removed)),
      ...actions()));
}
