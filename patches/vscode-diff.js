// A Codex turn update replaces its entire unified diff. Keep the source hunks
// intact so each editor can derive the remaining blocks after a partial undo.
const codexInlineDiff = (() => {
  const labels = CODEX_DIFF_LABELS;
  const roots = new Map();
  const editors = new Map();
  let textFiles;
  const reviews = new Map(), views = new Map();
  let files = new Map(), subscribed = false, activeThread, revision = 0;
  const tracked = new WeakSet();

  function filePath(path, root) {
    if (typeof path !== 'string' || !path || path === '/dev/null') return;
    path = path.replaceAll('\\', '/').replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '');
    if (!/^(?:[a-z]:\/|\/\/)/i.test(path)) {
      if (!root || path.startsWith('/') || path.split('/').includes('..')) return;
      path = root.replaceAll('\\', '/').replace(/\/$/, '') + '/' + path.replace(/^\.\//, '');
    }
    return path;
  }

  function fileKey(path, root) {
    return filePath(path, root)?.toLowerCase();
  }

  // Keep context lines for validation. A file watcher can deliver the new model
  // either before or after the notification, and the user may edit it meanwhile.
  function parse(diff, root, previous) {
    const result = new Map();
    // Cap both parsing and the number of DOM zones a generated patch can create.
    const lines = diff.split(/\r?\n/, 30001);
    if (lines.length > 30000) return result;
    let file, blockCount = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('diff --git ')) file = undefined;
      if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
        const nextPath = lines[++i].slice(4).split('\t')[0].replace(/^b\//, '');
        const deleted = nextPath === '/dev/null';
        const created = line.slice(4).split('\t')[0] === '/dev/null';
        const path = filePath(deleted ? line.slice(4).split('\t')[0].replace(/^a\//, '') : nextPath, root);
        const key = path?.toLowerCase();
        file = key ? {path, deleted, created, hunks:[], decisions:previous?.get(key)?.decisions ?? new Map()} : undefined;
        if (file) result.set(key, file);
        continue;
      }
      if (!file) continue;
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!header) continue;
      let old = Number(header[2] ?? 1), next = Number(header[4] ?? 1);
      let original = Number(header[1]) + (old === 0 ? 1 : 0);
      const start = Number(header[3]) + (next === 0 ? 1 : 0);
      const expected = [], blocks = [];
      let block;
      while ((old > 0 || next > 0) && i + 1 < lines.length) {
        const row = lines[i + 1], kind = row[0];
        if (kind === '\\') { i++; continue; } // No newline at end of file.
        if (kind !== '+' && kind !== '-' && kind !== ' ') break;
        i++;
        if (kind === ' ') block = undefined;
        else if (!block) {
          if (++blockCount > 1000) return new Map();
          block = {original, offset:expected.length, added:0, removed:[]};
          blocks.push(block);
        }
        if (kind === '-') block.removed.push(row.slice(1));
        else {
          expected.push(row.slice(1));
          if (kind === '+') block.added++;
          next--;
        }
        if (kind !== '+') { old--; original++; }
        if (block && lines[i+1]?.startsWith('\\ ')) {
          if (kind === '-') block.oldNoEol = true;
          if (kind === '+') block.newNoEol = true;
        }
      }
      if (old === 0 && next === 0 && start > 0 && blocks.length) {
        for (const b of blocks) {
          // New line numbers can shift as Codex edits earlier lines in the same turn.
          b.key = JSON.stringify([b.original, b.removed, expected.slice(b.offset, b.offset+b.added),
            b.oldNoEol, b.newNoEol]);
        }
        file.hunks.push({start, expected, blocks});
      }
    }
    return result;
  }

  function pending(file) {
    const result = [];
    let shift = 0;
    for (const source of file.hunks) {
      const start = source.start + shift, expected = [], blocks = [];
      let pos = 0;
      for (const b of source.blocks) {
        const decision = file.decisions.get(b.key);
        expected.push(...source.expected.slice(pos, b.offset));
        pos = b.offset + b.added;
        const incoming = source.expected.slice(b.offset, pos);
        const local = file.proposals?.get(b.key);
        if (!decision?.action) blocks.push({...b, line:start + expected.length,
          removed:local ?? b.removed, incoming:local ? incoming : undefined});
        const current = decision?.action === 'undo' ? local ?? b.removed :
          !decision?.action && local ? local : incoming;
        expected.push(...current);
        shift += current.length - b.added;
      }
      expected.push(...source.expected.slice(pos));
      if (blocks.length) result.push({start, expected, blocks});
    }
    return result;
  }

  // Replace just the changed lines, including their terminator if present.
  // End-of-file edits must not consume the preceding unchanged line's newline.
  function inverseEdit(model, block) {
    const {line, added, removed, oldNoEol, newNoEol} = block;
    const count = model.getLineCount();
    if (line > count) return;
    let end = line + added, column = 1;
    if (added && end === count + 1) {
      end = count;
      column = model.getLineMaxColumn(end);
    } else if (newNoEol || end > count) return;
    const eol = model.getEOL();
    const text = removed.join(eol) + (removed.length && !oldNoEol ? eol : '');
    return {range:{startLineNumber:line, startColumn:1, endLineNumber:end, endColumn:column}, text};
  }

  function matches(model, hunk) {
    const {start, expected} = hunk;
    if (!expected.length) return start === 1 && model.getValueLength() === 0;
    return start >= 1 && start + expected.length - 1 <= model.getLineCount() &&
      expected.every((line, i) => model.getLineContent(start + i) === line);
  }

  // Reconstruct the base only for a restored, dirty editor for which VS Code
  // has no saved snapshot. A partial match is never enough to refresh it.
  function originalText(file, lines, eol) {
    const before = [];
    let pos = 0;
    for (const hunk of file.hunks) {
      for (const b of hunk.blocks) {
        const at = hunk.start - 1 + b.offset;
        if (at < pos) return;
        while (pos < at) before.push(lines[pos++]);
        before.push(...b.removed);
        pos += b.added;
        if (b.newNoEol && !b.oldNoEol) before.push('');
        if (!b.newNoEol && b.oldNoEol) pos++;
      }
    }
    return before.concat(lines.slice(pos)).join(eol);
  }

  // A restored editor can be several disk revisions behind. If VS Code cannot
  // merge, offer the incoming lines as a proposal against the actual buffer.
  // Never infer an overlapping edit from a line number alone.
  function stageProposals(file, model, disk) {
    if (model.getLineCount() > 50000) return;
    const index = lineIndex(model);
    const proposals = new Map();
    let shift = 0;
    for (const source of file.hunks) {
      if (source.blocks.some(b => file.decisions.get(b.key)?.action)) continue;
      if (locate(model, {...source, start:source.start + shift}, index)) continue;
      const old = [], ranges = [];
      let pos = 0;
      for (const block of source.blocks) {
        old.push(...source.expected.slice(pos, block.offset));
        ranges.push({offset:old.length, block});
        old.push(...block.removed);
        pos = block.offset + block.added;
      }
      old.push(...source.expected.slice(pos));
      if (old.length && locate(model, {...source, start:source.start + shift, expected:old}, index)) {
        for (const block of source.blocks) proposals.set(block.key, block.removed);
        shift += old.length - source.expected.length;
        continue;
      }
      // Require unchanged context around both sides of a conflicting line.
      // Include nearby disk lines when the supplied diff has little context.
      const from = source.start - 1, to = from + source.expected.length;
      const last = ranges.at(-1);
      const before = disk.slice(Math.max(0, from - Math.max(0, 3 - ranges[0].offset)), from);
      const tail = old.length - last.offset - last.block.removed.length;
      const after = disk.slice(to, to + Math.max(0, 3 - tail));
      const context = [...before, ...old, ...after];
      const first = before.length + ranges[0].offset;
      const end = before.length + last.offset + last.block.removed.length;
      const left = context.slice(0, first), right = context.slice(end);
      if (!left.some(line => line.trim()) || !right.some(line => line.trim())) continue;
      const anchor = left.findIndex(line => line.trim());
      const candidates = index.get(left[anchor]) ?? [];
      if (candidates.length > 100) continue;
      let found;
      for (const line of candidates) {
        const start = line - anchor;
        if (!matches(model, {start, expected:left}) ||
            !matches(model, {start:start + end, expected:right})) continue;
        const expected = old.slice(), local = new Map();
        for (const {offset, block} of ranges) {
          const current = block.removed.map((_, i) => model.getLineContent(start + before.length + offset + i));
          for (let i = 0; i < current.length; i++) expected[offset + i] = current[i];
          local.set(block.key, current);
        }
        if (!matches(model, {start:start + before.length, expected})) continue;
        if (found) { found = undefined; break; }
        found = local;
      }
      if (!found) continue;
      for (const [key, current] of found) proposals.set(key, current);
      shift += old.length - source.expected.length;
    }
    if (proposals.size) file.proposals = proposals;
  }

  // VS Code's own three-way merge keeps unsaved edits, checks the disk etag
  // again, and updates the save baseline. Never revert or force-save a buffer.
  async function reconcile(file, copy, model) {
    const version = model.getVersionId();
    const key = fileKey(model.uri.fsPath);
    const token = {get isCancellationRequested() {
      return files.get(key) !== file || model.isDisposed() ||
        copy.textEditorModel !== model || model.getVersionId() !== version;
    }};
    try {
      const disk = await textFiles.read(model.uri, {encoding:copy.getEncoding(), acceptTextOnly:true});
      if (token.isCancellationRequested || !copy.isDirty() || disk.value.length > 4_000_000) return;
      const lines = disk.value.split(/\r\n|\r|\n/);
      const snapshot = {
        getLineCount:() => lines.length, getLineContent:i => lines[i-1],
        getValueLength:() => disk.value.length
      };
      if (!file.hunks.every(h => matches(snapshot, h))) return;
      const exact = (file.restored || copy.lastResolvedContent === undefined) &&
        originalText(file, lines, model.getEOL()) === model.getValue();
      if (copy.isDisposed()) return;
      const writable = !copy.isReadonly() && !disk.readonly;
      if (writable && copy.lastResolvedContent === undefined) {
        // Hot exit can restore a buffer after the file changed on disk.
        if (exact && copy.resolveFromContent && disk.value && !copy.hasState(2) &&
            disk.encoding === copy.getEncoding() && disk.value.split(model.getEOL()).length === lines.length) {
          await copy.resolveFromContent(disk, false);
        }
      } else if (writable && (!file.restored || exact) && copy.reconcileExternalChanges) {
        file.merged = await copy.reconcileExternalChanges(disk.value, token) === 0;
      }
      if (!file.merged && !token.isCancellationRequested) stageProposals(file, model, lines);
      file.preview = !file.restored || exact || !!file.proposals;
    } catch (error) {
      console.warn('Codex IDE could not merge the external edit', error);
    } finally {
      file.syncing = undefined;
      if (files.get(key) === file) refresh();
      else file.checked = undefined;
    }
  }

  function syncDirty(file, model) {
    if (!file.hunks.length || file.checked === model.id) return;
    file.checked = model.id;
    file.proposals = undefined;
    const copy = textFiles?.files.get(model.uri);
    if (!copy?.isDirty() || model.isTooLargeForSyncing() ||
        file.hunks.every(h => matches(model, h))) return;
    file.syncing = reconcile(file, copy, model);
  }

  function lineIndex(model) {
    const index = new Map();
    for (let i = 1; i <= model.getLineCount(); i++) {
      const line = model.getLineContent(i);
      if (!index.has(line)) index.set(line, []);
      index.get(line).push(i);
    }
    return index;
  }

  // Unsaved lines above a change can move it. Only offer edits on a unique
  // match of the complete hunk, never the nearest occurrence of one line.
  function locate(model, hunk, index) {
    if (matches(model, hunk)) return hunk;
    if (!index || !hunk.expected.length) return;
    // A blank context line can occur hundreds of times in a long document.
    let anchor = 0;
    for (let i = 1; i < hunk.expected.length; i++) {
      if ((index.get(hunk.expected[i])?.length ?? 0) < (index.get(hunk.expected[anchor])?.length ?? 0)) anchor = i;
    }
    const candidates = index.get(hunk.expected[anchor]) ?? [];
    if (candidates.length > 100) return;
    let found;
    for (const line of candidates) {
      const start = line - anchor;
      if (!matches(model, {start, expected:hunk.expected})) continue;
      if (found) return;
      found = start;
    }
    if (found) return {...hunk, start:found, blocks:hunk.blocks.map(b =>
      ({...b, line:b.line + found - hunk.start}))};
  }

  // Monaco sets the outer zone to the full scroll width. Keep its text in a
  // separate column that follows the visible editor width, even without word wrap.
  function textZone(editor, model, afterLineNumber, parts, preview = false) {
    const doc = editor.getContainerDomNode().ownerDocument;
    const domNode = doc.createElement('div');
    domNode.style.pointerEvents = 'none';
    domNode.style.overflow = 'hidden';
    const column = doc.createElement('div');
    column.className = 'codex-ide-zone-text';
    editor.applyFontInfo(column);
    column.style.tabSize = String(model.getOptions().tabSize);
    domNode.appendChild(column);
    if (preview) {
      const title = doc.createElement('div');
      title.className = 'codex-ide-preview-title';
      title.textContent = labels.preview[language(doc)];
      column.appendChild(title);
    }
    for (const [kind, lines] of parts) {
      if (!lines.length) continue;
      const text = doc.createElement('div');
      text.className = 'codex-ide-' + kind;
      // An empty final line needs a line box of its own.
      text.textContent = lines.join('\n') + (lines.at(-1) === '' ? '\u200b' : '');
      column.appendChild(text);
    }
    return {afterLineNumber, domNode, ordinal:1, suppressMouseDown:true};
  }

  function measureTextZones(editor, zones) {
    if (!zones.length) return;
    const doc = editor.getContainerDomNode().ownerDocument;
    // Measure in one layout pass before insertion. Offscreen zones are normally
    // display:none, so measuring after insertion would shift content on scroll.
    const holder = doc.createElement('div');
    holder.style.cssText = 'position:absolute;inset:0;contain:strict;visibility:hidden;pointer-events:none';
    for (const zone of zones) holder.appendChild(zone.domNode);
    doc.body.appendChild(holder);
    try {
      for (const zone of zones) zone.heightInPx = zone.domNode.offsetHeight;
    } finally {
      holder.remove();
    }
  }

  function language(doc) {
    return /^zh\b/i.test(globalThis._VSCODE_NLS_LANGUAGE || doc.documentElement.lang) ? 'zh' : 'en';
  }

  // Monaco's full overview ruler lane combines Left, Center and Right (1 | 2 | 4).
  const rulerColors = {
    added:'editorOverviewRuler.addedForeground',
    removed:'editorOverviewRuler.deletedForeground'
  };

  function markChange(decorations, model, block, previewOnly = false) {
    const {line, added, removed, incoming} = block;
    const last = model.getLineCount();
    function mark(kind, start, count = 0) {
      const first = Math.max(1, Math.min(start, last));
      const end = Math.min(last, first + Math.max(1, count) - 1);
      const name = 'codex-ide-' + kind;
      decorations.push({
        range:{startLineNumber:first, startColumn:1, endLineNumber:end, endColumn:model.getLineMaxColumn(end)},
        options:{
          description:name, isWholeLine:true, className:count ? name : undefined,
          overviewRuler:{color:{id:rulerColors[kind]}, position:7}
        }
      });
    }
    // View zones have no model line. Anchor their marker beside the real span
    // without painting the neighboring line in the editor.
    const oldLines = !previewOnly && incoming ? removed.length : 0;
    const newLines = !previewOnly && !incoming ? added : 0;
    if (oldLines) mark('removed', line, oldLines);
    else if (removed.length) mark('removed', line === 1 && added ? line + Math.max(1, newLines) : line - 1);
    if (newLines) mark('added', line, newLines);
    else if (added) mark('added', line + oldLines > last ? line - 1 : line + oldLines);
  }

  function installStyles(doc) {
    if (doc.getElementById('codex-ide-diff-style')) return;
    const style = doc.createElement('style');
    style.id = 'codex-ide-diff-style';
    style.textContent = `
      .monaco-editor .codex-ide-added {
        background:var(--vscode-diffEditor-insertedLineBackground,rgba(46,160,67,.2));
      }
      .monaco-editor .codex-ide-removed {
        background:var(--vscode-diffEditor-removedLineBackground,rgba(248,81,73,.2));
      }
      .codex-ide-zone-text {
        white-space:break-spaces; overflow-wrap:anywhere; word-break:normal;
        color:var(--vscode-editor-foreground); user-select:none;
      }
      .codex-ide-preview-title {
        color:var(--vscode-descriptionForeground); font-size:12px;
        font-family:var(--vscode-font-family);
      }
      .codex-ide-file-actions { flex:none; height:100%; white-space:nowrap }
      .codex-ide-actions {
        display:flex; justify-content:flex-end; align-items:center; gap:4px;
        box-sizing:border-box; padding-right:6px; height:100%; pointer-events:none;
      }
      .codex-ide-actions button {
        cursor:pointer; pointer-events:auto; font:12px/18px var(--vscode-font-family);
        border:1px solid var(--vscode-contrastBorder,transparent); border-radius:4px;
        padding:0 9px; color:#fff;
      }
      .codex-ide-actions .codex-ide-keep { background:#197344 }
      .codex-ide-actions .codex-ide-keep:enabled:hover { background:#1b804c }
      .codex-ide-actions .codex-ide-undo { background:#b23740 }
      .codex-ide-actions .codex-ide-undo:enabled:hover { background:#c43e48 }
      .codex-ide-actions button:focus-visible { outline:1px solid var(--vscode-focusBorder) }
      .codex-ide-actions button:disabled { opacity:.5; cursor:default }
    `;
    doc.head.appendChild(style);
  }

  function actionRow(doc, decide, {all = false, readOnly, applied, proposed, unmatched}) {
    const zone = doc.createElement('div');
    if (all) zone.className = 'codex-ide-file-actions';
    // Monaco's text layer sits above view zones. Only the buttons should catch clicks.
    zone.style.zIndex = '2';
    zone.style.pointerEvents = 'none';
    const row = doc.createElement('div');
    row.className = 'codex-ide-actions';
    const lang = language(doc);
    for (const action of ['undo', 'keep']) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'codex-ide-' + action;
      button.textContent = labels[all ? action + 'All' : action][lang];
      button.disabled = unmatched || (readOnly && (action === 'keep' ? proposed : applied));
      if (unmatched) button.title = labels.unmatched[lang];
      button.onmousedown = e => { e.preventDefault(); e.stopPropagation(); };
      button.onkeydown = e => e.stopPropagation();
      button.onclick = e => { e.stopPropagation(); decide(action); };
      row.appendChild(button);
    }
    zone.appendChild(row);
    return zone;
  }

  function reviewHunks(file, model) {
    let index;
    return pending(file).map(source => {
      if ((file.merged || file.preview) && !index && !matches(model, source) &&
          model.getLineCount() <= 50000) index = lineIndex(model);
      return {source, hunk:locate(model, source, index)};
    });
  }

  // Both the editor controls and the summary use the same hunk checks and edits.
  function planDecision(file, model, hunks, action, readOnly) {
    if (!hunks.length || hunks.some(h => !h || !matches(model, h))) return;
    const blocks = hunks.flatMap(h => h.blocks);
    if (blocks.some(b => file.decisions.get(b.key)?.action)) return;
    // Preview text isn't in the buffer yet. Keep inserts it and Undo leaves it alone.
    const changes = blocks.filter(b => b.incoming ? action === 'keep' : action === 'undo');
    if (changes.length && readOnly) return;
    const edits = changes.map(b => inverseEdit(model, b.incoming ? {
      line:b.line, added:b.removed.length, removed:b.incoming,
      oldNoEol:b.newNoEol, newNoEol:b.oldNoEol
    } : b));
    if (edits.some((edit, i) => !edit || (i > 0 &&
        edits[i-1].range.endLineNumber > edit.range.startLineNumber))) return;
    return {file, model, blocks, action, edits, version:model.getVersionId(), before:model.getAlternativeVersionId()};
  }

  // A workspace edit can affect documents with no visible editor, including
  // when VS Code undoes a group from a different tab.
  function trackUndo(model) {
    if (tracked.has(model)) return;
    tracked.add(model);
    const key = fileKey(model.uri.fsPath);
    model.onDidChangeContent(event => {
      if (!event.isUndoing && !event.isRedoing) return;
      queueMicrotask(() => {
        if (model.isDisposed()) return;
        const version = model.getAlternativeVersionId();
        for (const [threadId, review] of reviews) {
          const file = review.files.get(key);
          if (!file) continue;
          let changed = false;
          for (const decision of file.decisions.values()) {
            if (decision.modelId !== model.id) continue;
            if (event.isUndoing && decision.before === version) decision.action = undefined;
            else if (event.isRedoing && decision.after === version) decision.action = decision.redo;
            else continue;
            changed = true;
          }
          if (changed) {
            review.revision = ++revision;
            publish(threadId);
          }
        }
      });
    });
  }

  function recordDecision({file, model, action, blocks, edits, before}) {
    const decision = {action};
    if (edits.length) {
      trackUndo(model);
      Object.assign(decision, {before, after:model.getAlternativeVersionId(), modelId:model.id, redo:action});
    }
    for (const b of blocks) file.decisions.set(b.key, {...decision});
  }

  function attach(editor) {
    if (editor.isSimpleWidget || editors.has(editor)) return;
    let zones = [], rows = [], timer, active, header, measuredWidth;
    const highlights = editor.createDecorationsCollection();

    function columnWidth() {
      const {contentWidth, verticalScrollbarWidth} = editor.getLayoutInfo();
      return Math.max(1, contentWidth - verticalScrollbarWidth);
    }

    function alignRows() {
      if (!rows.length) return;
      const left = editor.getScrollLeft();
      for (const row of rows) {
        row.style.transform = 'translateX(' + left + 'px)';
      }
    }

    function render() {
      const model = editor.getModel();
      const key = model?.uri.scheme === 'file' && !editor.getRawOptions().inDiffEditor &&
        fileKey(model.uri.fsPath);
      const file = files.get(key)?.deleted ? undefined : files.get(key);
      if (!file && !active) return;
      header?.remove();
      header = undefined;
      active = file;
      const decorations = [], nextZones = [], textZones = [];
      rows = [];
      function addTextZone(zone) {
        rows.push(zone.domNode.firstChild);
        textZones.push(zone);
        nextZones.push(zone);
      }
      if (file) {
        const doc = editor.getContainerDomNode().ownerDocument;
        installStyles(doc);
        const version = model.getVersionId();
        syncDirty(file, model);
        const ready = !file.syncing && (!file.restored || file.preview);
        const sources = ready ? reviewHunks(file, model) : [];
        const targets = [], readOnly = editor.getRawOptions().readOnly;
        function controlsFor(hunks, all = false, unmatched = false) {
          const blocks = hunks.flatMap(h => h.blocks);
          return actionRow(doc, action => decide(action, hunks), {
            all, readOnly, unmatched, proposed:blocks.some(b => b.incoming), applied:blocks.some(b => !b.incoming)
          });
        }
        function decide(action, hunks) {
          const review = reviews.get(activeThread);
          if (!review || review.busy || editor.getModel() !== model ||
              files.get(key) !== file || model.getVersionId() !== version) return;
          const plan = planDecision(file, model, hunks, action, editor.getRawOptions().readOnly);
          if (!plan) return;
          if (plan.edits.length) {
            editor.pushUndoStop();
            if (!editor.executeEdits('codex-ide.' + action, plan.edits)) return;
            editor.pushUndoStop();
          }
          recordDecision(plan);
          review.revision = ++revision;
          review.failed = false;
          refresh();
          editor.focus();
        }
        for (const {source, hunk} of sources) {
          if (!hunk) {
            if (file.preview) {
              for (const block of source.blocks) markChange(decorations, model, block, true);
              const after = Math.min(source.blocks[0].line-1, model.getLineCount());
              const parts = source.blocks.flatMap(b => [
                ['removed', b.removed],
                ['added', b.incoming ?? source.expected.slice(b.line-source.start, b.line-source.start+b.added)]
              ]);
              addTextZone(textZone(editor, model, after, parts, true));
              const controls = controlsFor([], false, true);
              rows.push(controls.firstChild);
              nextZones.push({afterLineNumber:after, heightInPx:26,
                domNode:controls, suppressMouseDown:true, ordinal:2});
            }
            continue;
          }
          targets.push(hunk);
          for (const block of hunk.blocks) {
            const {line, added, removed, incoming} = block;
            const count = incoming ? removed.length : added;
            const extra = incoming ?? removed;
            markChange(decorations, model, block);
            if (extra.length) {
              addTextZone(textZone(editor, model, line-1+(incoming ? count : 0),
                [[incoming ? 'added' : 'removed', extra]]));
            }
            const controls = controlsFor([{...hunk, blocks:[block]}]);
            rows.push(controls.firstChild);
            nextZones.push({afterLineNumber:line+count-1, heightInPx:26, domNode:controls,
              suppressMouseDown:true, ordinal:2});
          }
        }
        if (targets.length || (file.preview && sources.length)) {
          header = controlsFor(targets, true, targets.length !== sources.length);
          const group = editor.getContainerDomNode().closest('.editor-group-container');
          const bar = group?.querySelector('.breadcrumbs-below-tabs:not(.hidden) .breadcrumbs-control:not(.hidden)');
          if (bar) bar.appendChild(header);
          else {
            rows.push(header.firstChild);
            nextZones.push({afterLineNumber:0, heightInPx:26, domNode:header, suppressMouseDown:true, ordinal:0});
          }
        }
      }
      measuredWidth = columnWidth();
      for (const row of rows) row.style.width = measuredWidth + 'px';
      measureTextZones(editor, textZones);
      highlights.set(decorations);
      if (zones.length || nextZones.length) editor.changeViewZones(accessor => {
        for (const id of zones) accessor.removeZone(id);
        zones = nextZones.map(zone => accessor.addZone(zone));
      });
      alignRows();
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try { render(); } catch (error) { console.warn('Codex IDE inline diff', error); }
      }, 30);
    }
    editors.set(editor, schedule);
    const listeners = [
      editor.onDidChangeModel(() => {
        // Monaco disposes the old view (including all its zones) on a model swap.
        zones = [];
        rows = [];
        header?.remove();
        schedule();
      }),
      editor.onDidScrollChange(event => { if (event.scrollLeftChanged) alignRows(); }),
      editor.onDidLayoutChange(() => {
        if (active && measuredWidth !== columnWidth()) schedule();
      }),
      editor.onDidChangeModelContent(() => { if (active) schedule(); }),
      editor.onDidChangeConfiguration(() => { if (active) schedule(); }),
      editor.onDidChangeModelOptions(() => { if (active) schedule(); }),
      editor.onDidDispose(() => {
        clearTimeout(timer);
        header?.remove();
        editors.delete(editor);
        for (const listener of listeners) listener.dispose();
      })
    ];
    schedule();
  }

  // A window reload loses live notifications. Only consider the most recent
  // patch for each restored dirty file, and require both versions to match.
  function restoredFiles(thread, root) {
    const candidates = new Set();
    for (const copy of textFiles?.files.models ?? []) {
      if (copy.resource.scheme === 'file' && copy.isDirty())
        candidates.add(fileKey(copy.resource.fsPath));
    }
    const result = new Map();
    for (let t = thread.turns.length - 1; t >= 0 && candidates.size; t--) {
      const items = thread.turns[t].items ?? [];
      for (let i = items.length - 1; i >= 0 && candidates.size; i--) {
        const item = items[i];
        if (item.type !== 'fileChange' || item.status !== 'completed') continue;
        for (const change of item.changes ?? []) {
          const path = change.kind?.move_path ?? change.path;
          const key = fileKey(path, root);
          if (!candidates.delete(key) || change.kind?.type !== 'update') continue;
          if (typeof change.diff !== 'string' || change.diff.length > 2_000_000) continue;
          const start = change.diff.search(/^@@ -/m);
          if (start < 0) continue;
          const file = parse('--- a/' + path + '\n+++ b/' + path + '\n' + change.diff.slice(start), root).get(key);
          if (file?.hunks.length) result.set(key, {...file, restored:true});
        }
      }
    }
    return result;
  }

  function reviewFiles(review) {
    const root = review.root?.replace(/\/?$/, '/').toLowerCase();
    const entries = [];
    for (const file of review.files.values()) {
      if (file.restored && !file.preview) continue;
      let added = 0, removed = 0;
      for (const hunk of file.hunks) for (const block of hunk.blocks) {
        if (file.decisions.get(block.key)?.action) continue;
        added += block.added;
        removed += block.removed.length;
      }
      if (!added && !removed) continue;
      const path = root && file.path.toLowerCase().startsWith(root) ? file.path.slice(root.length) : file.path;
      entries.push({file, row:{path, added, removed, deleted:file.deleted}});
    }
    return entries;
  }

  function publish(threadId) {
    const review = reviews.get(threadId);
    const summary = review ? reviewFiles(review).map(entry => entry.row) : [];
    for (const [view, id] of views) {
      if (id === threadId) void view.postMessage({type:'codex-ide-summary', threadId, files:summary,
        revision:review?.revision, busy:!!review?.busy, failed:!!review?.failed});
    }
  }

  // A file creation/deletion is reversible only if the diff describes the
  // entire file. Never replace a recreated file or delete subsequent edits.
  async function fileOperation(review, file, resource, fs) {
    const root = fileKey(review.root)?.replace(/\/$/, '');
    const hunk = file.hunks[0], block = hunk.blocks[0];
    if (!root || !file.path.toLowerCase().startsWith(root + '/') || file.path.split('/').includes('..') ||
        file.hunks.length !== 1 || hunk.start !== 1 || hunk.blocks.length !== 1 ||
        block.offset || textFiles.files.get(resource)?.isDirty()) throw Error('File changed');
    if (file.deleted) {
      if (block.added || await fs.exists(resource)) throw Error('File already exists');
      const text = block.removed.join('\n') + (block.oldNoEol ? '' : '\n');
      const contents = await textFiles.getEncodedReadable(resource, text);
      return {newResource:resource, options:{overwrite:false, contents}};
    }
    const stat = await fs.stat(resource);
    const disk = await textFiles.read(resource, {acceptTextOnly:true});
    const expected = hunk.expected.join('\n') + (block.newNoEol ? '' : '\n');
    if (!stat.isFile || stat.isSymbolicLink || disk.readonly || block.removed.length ||
        hunk.expected.length !== block.added || disk.value.replaceAll('\r\n', '\n') !== expected)
      throw Error('New file has changed');
    return {oldResource:resource, options:{recursive:false}, etag:stat.etag};
  }

  async function applySummary(view, message, review, {models, bulk, fs}) {
    const {threadId, path, action} = message;
    const selected = reviewFiles(review).filter(({row}) => path === undefined || row.path === path);
    if (!selected.length || review.busy || review.revision !== message.revision) return;
    const references = [], plans = [], edits = [], operations = [];
    review.busy = true;
    review.failed = false;
    publish(threadId);
    const current = () => reviews.get(threadId) === review && views.get(view) === threadId &&
      activeThread === threadId && review.revision === message.revision;
    try {
      for (const {file} of selected) {
        if (!current()) return;
        const resource = review.uri?.constructor.file(file.path);
        if (!resource) throw Error('No local file URI');
        if (file.deleted || (file.created && action === 'undo')) {
          if (action === 'undo') operations.push(await fileOperation(review, file, resource, fs));
          plans.push({file, action, edits:[], blocks:pending(file).flatMap(h => h.blocks)});
          continue;
        }
        // Resolve in the background, without opening tabs or changing focus.
        const ref = await models.createModelReference(resource);
        references.push(ref);
        const model = ref.object.textEditorModel;
        if (!current()) return;
        syncDirty(file, model);
        if (file.syncing) await file.syncing;
        const hunks = reviewHunks(file, model).map(entry => entry.hunk);
        const plan = planDecision(file, model, hunks, action, ref.object.isReadonly());
        if (!plan) throw Error('Unmatched change');
        plans.push(plan);
        for (const textEdit of plan.edits) edits.push({resource, versionId:plan.version, textEdit});
      }
      // File deletions have no model version. Check their disk version again
      // after the other models have loaded, before submitting the group.
      for (const op of operations) {
        if (op.oldResource && (await fs.stat(op.oldResource)).etag !== op.etag)
          throw Error('New file changed during review');
      }
      // Validate all files before the first write, then let VS Code group the edits for Undo.
      if (!current()) return;
      if (plans.some(p => p.model && (p.model.isDisposed() || p.model.getVersionId() !== p.version)) ||
          operations.some(op => textFiles.files.get(op.oldResource ?? op.newResource)?.isDirty()))
        throw Error('Review changed');
      for (const {oldResource, newResource, options} of operations) edits.push({oldResource, newResource, options});
      if (edits.length) {
        const label = labels[action + 'All'][language(view.element.ownerDocument)];
        const result = await bulk.apply(edits, {label:'Codex · ' + label, code:'codex-ide.' + action});
        if (!result.isApplied) throw Error('Workspace edit failed');
      }
      for (const plan of plans) recordDecision(plan);
    } catch (error) {
      review.failed = true;
      console.warn('Codex IDE review', error);
    } finally {
      for (const ref of references) ref.dispose();
      review.busy = false;
      review.revision = ++revision;
      if (activeThread === threadId) refresh();
      else publish(threadId);
    }
  }

  function refresh() {
    publish(activeThread);
    for (const schedule of editors.values()) schedule();
  }

  function activate(threadId) {
    activeThread = threadId;
    files = reviews.get(threadId)?.files ?? new Map();
    for (const copy of textFiles?.files.models ?? []) {
      if (copy.resource.scheme !== 'file' || !copy.textEditorModel) continue;
      const file = files.get(fileKey(copy.resource.fsPath));
      if (file && !file.deleted) syncDirty(file, copy.textEditorModel);
    }
    refresh();
  }

  function isCodex(view) {
    const id = view.extension?.id?.value ?? view.extension?.id;
    return typeof id === 'string' && id.toLowerCase() === 'openai.chatgpt';
  }

  function reviewRoot(threadId, turnId) {
    const info = roots.get(threadId);
    if (turnId && info?.turnId === turnId) return info.turnCwd ?? info.cwd;
    // A new turn can start before the previous review is replaced.
    const previous = reviews.get(threadId);
    if (info?.turnId && previous?.turnId === turnId && previous?.root) return previous.root;
    return info?.cwd;
  }

  // Diff notifications and the chat's directory can arrive in either order.
  // Never guess a relative path from the window's workspace, even with one folder.
  function rememberRoot(threadId, cwd, turnId, turnCwd) {
    if (!threadId) return;
    const info = roots.get(threadId) ?? {};
    info.cwd = filePath(cwd) ?? info.cwd;
    const directory = filePath(turnCwd);
    if (turnId && (directory || turnId !== info.turnId)) Object.assign(info, {turnId, turnCwd:directory});
    roots.set(threadId, info);
    const previous = reviews.get(threadId);
    if (!previous?.diff) return;
    const root = reviewRoot(threadId, previous.turnId);
    if (!root || previous.root === root) return;
    // Replace the review so pending actions against the old paths are invalidated.
    const files = parse(previous.diff, root, previous.files);
    reviews.set(threadId, {...previous, root, files, revision:++revision, failed:false, busy:false});
    if (activeThread === threadId) activate(threadId);
    else publish(threadId);
  }

  function observe(view, message, services) {
    try {
      if (!isCodex(view)) return;
      // Begin retaining the saved baseline before the first turn changes a file.
      if (!textFiles) {
        textFiles = services()[2];
        textFiles?.files.retainResolvedContent?.();
      }
      if (message?.hostId !== 'local') return;
      const {type, method, params} = message;
      // Relative diff headers are rooted in the thread's working directory.
      const thread = type === 'mcp-response' ? message.message?.result?.thread :
        type === 'mcp-notification' && method === 'thread/started' ? params?.thread : undefined;
      if (thread?.id) rememberRoot(thread.id, thread.cwd);
      if (method === 'thread/deleted') {
        roots.delete(params?.threadId);
        reviews.delete(params?.threadId);
        if (params?.threadId === activeThread) activate(activeThread);
        else publish(params?.threadId);
        return;
      }
      const live = type === 'mcp-notification' && method === 'turn/diff/updated' && typeof params?.diff === 'string';
      if (!live && (!thread?.turns?.length || reviews.has(thread.id))) return;
      const [codeEditors, workspace] = services();
      const folders = workspace.getWorkspace().folders;
      const threadId = live ? params.threadId : thread.id;
      const root = reviewRoot(threadId, live ? params.turnId : undefined);
      const previous = reviews.get(threadId);
      let review;
      if (live) {
        const {turnId} = params;
        const sameTurn = previous && previous.turnId === turnId && previous.root === root;
        // Bound the amount of work on the renderer thread for generated files.
        const diff = params.diff.length <= 2_000_000 ? params.diff : '';
        if (sameTurn && previous.diff === diff) return;
        review = {turnId, root, diff, files:parse(diff, root, sameTurn ? previous.files : undefined)};
      } else {
        review = {root, files:restoredFiles(thread, root)};
        if (!review.files.size) return;
      }
      review.uri = folders[0]?.uri ?? view.extension.location ?? textFiles?.files.models[0]?.resource;
      review.revision = ++revision;
      reviews.delete(threadId);
      reviews.set(threadId, review);
      // Background notifications must not replace the selected chat's decorations.
      if (!views.size || activeThread === threadId) activate(threadId);
      else publish(threadId);
      if (reviews.size > 12) {
        const oldest = [...reviews.keys()].find(id => id !== activeThread && id !== threadId);
        reviews.delete(oldest);
      }
      if (!subscribed) {
        subscribed = true;
        codeEditors.onCodeEditorAdd(attach);
        for (const editor of codeEditors.listCodeEditors()) attach(editor);
      }
    } catch (error) {
      console.warn('Codex IDE inline diff', error);
    }
  }

  observe.subscribe = (view, message, getServices) => {
    if (message?.type !== 'codex-ide-review' || !isCodex(view)) return false;
    const {threadId, path} = message;
    if (typeof threadId !== 'string') return true;
    if (message.detach) {
      if (views.get(view) === threadId) views.set(view, undefined);
      if (activeThread === threadId) activate([...views.values()].find(Boolean));
      return true;
    }
    if (message.action !== undefined) {
      const review = reviews.get(threadId);
      if (!review || views.get(view) !== threadId || review.revision !== message.revision ||
          !['keep', 'undo'].includes(message.action)) return true;
      if (activeThread !== threadId) activate(threadId);
      void applySummary(view, message, review, getServices());
      return true;
    }
    if (typeof path === 'string') {
      // Only open files present in the requesting chat's own patch.
      if (views.get(view) !== threadId) return true;
      const review = reviews.get(threadId);
      if (!review || review.revision !== message.revision) return true;
      const file = reviewFiles(review).find(entry => entry.row.path === path)?.file;
      const uri = review.uri;
      if (file && !file.deleted && uri && pending(file).length) {
        if (activeThread !== threadId) activate(threadId);
        void getServices().editors.openEditor({resource:uri.constructor.file(file.path)});
      }
      return true;
    }
    if (!views.has(view)) view._mountDisposables.add({dispose:() => views.delete(view)});
    rememberRoot(threadId, message.cwd, message.turnId, message.turnCwd);
    views.set(view, threadId);
    if (activeThread !== threadId) activate(threadId);
    else publish(threadId);
    return true;
  };
  return observe;
})();
