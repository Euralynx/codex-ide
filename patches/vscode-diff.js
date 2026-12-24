// Each update replaces the current turn's diff. Earlier unresolved changes
// belong to the chat and must survive both empty turns and new snapshots.
const codexInlineDiff = (() => {
  const labels = CODEX_DIFF_LABELS;
  const roots = new Map();
  const editors = new Map();
  let textFiles, storage, uri, fileService, pruneTimer;
  const storagePrefix = 'codexIDE.review.v1.';
  const reviews = new Map(), views = new Map();
  let files = new Map(), activeThread, revision = 0;
  const tracked = new WeakMap();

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

  function identify({expected, blocks}) {
    for (const b of blocks) {
      // New line numbers can shift as Codex edits earlier lines in the same turn.
      b.key = JSON.stringify([b.original, b.removed, expected.slice(b.offset, b.offset+b.added),
        b.oldNoEol, b.newNoEol]);
    }
  }

  // Keep context lines for validation. A file watcher can deliver the new model
  // either before or after the notification, and the user may edit it meanwhile.
  function parse(diff, root) {
    const result = new Map();
    // Cap both parsing and the number of DOM zones a generated patch can create.
    const lines = diff.split(/\r?\n/, 30001);
    if (lines.length > 30000) return;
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
        file = key ? {path, root, deleted, created, hunks:[], decisions:new Map()} : undefined;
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
          if (++blockCount > 1000) return;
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
        identify({expected, blocks});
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

  // Freeze only unresolved changes at the turn boundary. A Keep becomes part
  // of the baseline, and an Undo moves the following lines back into place.
  function outstanding(review) {
    const base = new Map();
    if (!review) return base;
    for (const {file} of reviewFiles(review)) {
      const {path, root, created, deleted, deletedEol, conflict} = file;
      const hunks = pending({...file, proposals:undefined});
      let shift = 0;
      for (const h of hunks) {
        for (const b of h.blocks) {
          b.offset = b.line - h.start;
          b.original = b.line + shift;
          shift += b.removed.length - b.added;
          delete b.line;
        }
        identify(h);
      }
      base.set(fileKey(path), {path, root, created, deleted, deletedEol, conflict, hunks});
    }
    return base;
  }

  // Compose A -> B and B -> C in B's coordinates. Only the hunk ranges
  // are known. Never fill gaps by reading a potentially edited buffer.
  function compose(prior, next) {
    if (prior.conflict) return;
    const spans = [];
    for (const h of prior.hunks) {
      spans.push({start:h.start, lines:h.expected, edits:h.blocks.map(b => {
        const start = h.start + b.offset;
        return {start, end:start + b.added, before:b.removed, oldNoEol:b.oldNoEol, newNoEol:b.newNoEol};
      })});
    }
    for (const h of next.hunks) {
      const start = h.blocks[0].original - h.blocks[0].offset;
      const lines = [], edits = [];
      let pos = 0;
      for (const b of h.blocks) {
        lines.push(...h.expected.slice(pos, b.offset), ...b.removed);
        pos = b.offset + b.added;
        edits.push({start:b.original, end:b.original + b.removed.length,
          after:h.expected.slice(b.offset, pos), oldNoEol:b.oldNoEol, newNoEol:b.newNoEol});
      }
      lines.push(...h.expected.slice(pos));
      spans.push({start, lines, edits});
    }

    const groups = [];
    for (const span of spans.sort((a, b) => a.start - b.start)) {
      let group = groups.at(-1);
      if (!group || span.start > group.start + group.lines.length) {
        group = {start:span.start, lines:[], edits:[]};
        groups.push(group);
      }
      const offset = span.start - group.start;
      for (let i = 0; i < span.lines.length; i++) {
        if (offset+i < group.lines.length && group.lines[offset+i] !== span.lines[i]) return;
        group.lines[offset+i] = span.lines[i];
      }
      group.edits.push(...span.edits);
    }

    const hunks = [];
    let oldShift = 0, newShift = 0;
    for (const group of groups) {
      const start = group.start + newShift, expected = [], blocks = [];
      const slice = (a, b) => group.lines.slice(a - group.start, b - group.start);
      const edits = group.edits.sort((a, b) => a.start - b.start || a.end - b.end);
      let pos = group.start;
      for (let i = 0; i < edits.length;) {
        // Edits to the same lines form one block, even when the second turn
        // replaces only part of the first insertion.
        const from = edits[i].start, first = i;
        let end = from;
        while (i < edits.length && edits[i].start <= end) end = Math.max(end, edits[i++].end);
        const cluster = edits.slice(first, i);
        function side(field) {
          const result = [];
          let cursor = from;
          for (const edit of cluster) {
            if (!edit[field]) continue;
            result.push(...slice(cursor, edit.start), ...edit[field]);
            cursor = edit.end;
          }
          return result.concat(slice(cursor, end));
        }
        const removed = side('before'), added = side('after');
        expected.push(...slice(pos, from));
        const lastPrior = cluster.findLast(e => e.before && e.end === end);
        const lastNext = cluster.findLast(e => e.after && e.end === end);
        const oldNoEol = (lastPrior ?? lastNext).oldNoEol;
        const newNoEol = (lastNext ?? lastPrior).newNoEol;
        // A later turn can restore just one end of a previous replacement.
        let left = 0, right = 0;
        while (left < removed.length && removed[left] === added[left] &&
            !!(oldNoEol && left === removed.length - 1) === !!(newNoEol && left === added.length - 1)) left++;
        while (!oldNoEol && !newNoEol && right < Math.min(removed.length, added.length) - left &&
            removed.at(-1-right) === added.at(-1-right)) right++;
        if (left + right !== removed.length || removed.length !== added.length) {
          blocks.push({original:from + oldShift + left, offset:expected.length + left,
            removed:removed.slice(left, removed.length - right), added:added.length - left - right,
            oldNoEol, newNoEol});
        }
        expected.push(...added);
        oldShift += removed.length - (end - from);
        newShift += added.length - (end - from);
        pos = end;
      }
      if (blocks.length) {
        expected.push(...slice(pos));
        identify({expected, blocks});
        hunks.push({start, expected, blocks});
      }
    }
    return hunks;
  }

  // Notifications within a turn are cumulative. Always use the same frozen
  // base for them so a repeated snapshot cannot double the changes.
  function combine(base, diff, root, previous) {
    const incoming = parse(diff, root);
    if (!incoming) return;
    return mergeFiles(base, incoming, previous);
  }

  function mergeFiles(base, incoming, previous) {
    const result = new Map();
    for (const [key, file] of base) result.set(key, {...file, persisted:true});
    for (const [key, file] of incoming) {
      if (!file.hunks.length) continue;
      const prior = base.get(key);
      if (prior) {
        const hunks = compose(prior, file);
        if (!hunks) {
          file.conflict = true;
          file.hunks = prior.hunks.concat(file.hunks);
        } else {
          file.hunks = hunks;
          file.created = prior.created;
          if (file.created) file.root = prior.root;
        }
      }
      result.set(key, file);
    }
    for (const [key, file] of result) {
      const prior = previous?.get(key);
      // A cumulative notification for another file must not reset a locally
      // edited review, including one the user has already reverted in full.
      if (prior?.initial && JSON.stringify(prior.initial) === JSON.stringify(file.hunks))
        result.set(key, prior);
      else file.decisions = prior?.decisions ?? new Map();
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
      // Restoring a review must never refresh an unsaved buffer from disk.
      const writable = !file.persisted && !copy.isReadonly() && !disk.readonly;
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
      if (files.get(key) === file) {
        if (!model.isDisposed()) bindModel(file, model);
        refresh();
      }
      else file.checked = undefined;
    }
  }

  function syncDirty(file, model) {
    if (file.conflict || !file.hunks.length) return;
    if (file.checked === model.id) return bindModel(file, model);
    file.checked = model.id;
    file.proposals = undefined;
    const copy = textFiles?.files.get(model.uri);
    if (!copy?.isDirty() || model.isTooLargeForSyncing() ||
        file.hunks.every(h => matches(model, h))) return bindModel(file, model);
    if (canRecover(file) && bindModel(file, model)) return;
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

  // Ranges here are zero-based and half-open. An empty last model line is
  // the preceding line's terminator, not an extra line in a unified diff.
  function lineChanges(before, after) {
    if (!before.length && !after.length) return [];
    if (before.length === 1 && after.length === 1)
      return before[0] === after[0] ? [] : [{start:0, end:1, length:1}];
    if (!before.length || !after.length) return [{start:0, end:before.length, length:after.length}];
    const result = CODEX_LINES_DIFF.getDefault().computeDiff(before, after,
      {ignoreTrimWhitespace:false, computeMoves:false, maxComputationTimeMs:200});
    if (result.hitTimeout) return;
    return result.changes.map(({original, modified}) => ({
      start:original.startLineNumber - 1, end:original.endLineNumberExclusive - 1,
      length:modified.endLineNumberExclusive - modified.startLineNumber
    }));
  }

  function contentLines(lines) {
    return lines.at(-1) === '' ? lines.slice(0, -1) : lines;
  }

  // Use the editor's actual positions for typing, even among identical lines.
  // Trim unchanged boundary lines (e.g. a whole-line deletion ending at column 1).
  function editRanges(before, after, range) {
    let start = range ? Math.min(range.startLineNumber - 1, before.length) : 0;
    let end = range ? Math.min(range.endLineNumber, before.length) : before.length;
    let next = end + after.length - before.length;
    while (start < end && start < next && before[start] === after[start]) start++;
    while (end > start && next > start && before[end-1] === after[next-1]) { end--; next--; }
    if (end - start > 1 && next - start > 1) {
      // A single paste or format edit can also contain unchanged lines.
      return lineChanges(before.slice(start, end), after.slice(start, next))?.map(change =>
        ({...change, start:start + change.start, end:start + change.end}));
    }
    return start === end && start === next ? [] : [{start, end, length:next - start}];
  }

  // Interleave manual edits with the pending ranges in the old buffer. An
  // independent edit only moves subsequent ranges. For an overlap, reconstruct
  // that region's pre-agent text and let Monaco split the remaining changes.
  function rebase(hunks, previous, current, {event, ranges}) {
    const before = contentLines(previous), after = contentLines(current);
    if (event) ranges = event.changes.length === 1 ?
      editRanges(before, after, event.changes[0].range) : lineChanges(before, after);
    if (!ranges) return;
    for (const h of hunks) for (const block of h.blocks) {
      const start = block.line - 1;
      ranges.push({start, end:start + block.added, block});
    }
    const groups = [];
    for (const range of ranges.sort((a, b) => a.start - b.start || a.end - b.end)) {
      let group = groups.at(-1);
      // Inserting at a deletion's empty range can restore the removed lines.
      const sameGap = group && group.start === group.end && range.start === group.start && range.start === range.end;
      if (!group || (range.start >= group.end && !sameGap)) {
        group = {start:range.start, end:range.end, delta:0, blocks:[]};
        groups.push(group);
      }
      group.end = Math.max(group.end, range.end);
      if (range.block) group.blocks.push(range.block);
      else {
        group.edited = true;
        group.delta += range.length - (range.end - range.start);
      }
    }
    let shift = 0, originalShift = 0;
    const result = [];
    for (const group of groups) {
      const {start, end, blocks, delta} = group;
      const at = start + shift;
      shift += delta;
      if (!blocks.length) continue;
      const length = end - start + delta;
      const original = [];
      let pos = start;
      for (const b of blocks) {
        // A selection can delete both the agent's lines and neighboring
        // user text. Don't turn the user's deletion into a new review.
        if (length) original.push(...before.slice(pos, b.line - 1));
        original.push(...b.removed);
        pos = b.line - 1 + b.added;
      }
      if (length) original.push(...before.slice(pos, end));
      const changes = group.edited ? lineChanges(original, after.slice(at, at + length)) :
        [{start:0, end:original.length, length}];
      if (!changes) return;
      let offset = 0;
      for (const change of changes) {
        const index = at + change.start + offset, added = change.length;
        const removed = original.slice(change.start, change.end);
        let h = result.at(-1);
        const from = Math.max(0, index - 3), to = index + added + 3;
        if (!h || from > h.start - 1 + h.expected.length) {
          h = {start:from + 1, expected:[], blocks:[]};
          result.push(h);
        }
        h.expected.push(...after.slice(h.start - 1 + h.expected.length, to));
        const oldNoEol = change.end === original.length && blocks.at(-1).oldNoEol;
        const newNoEol = added && index + added === after.length && current.at(-1) !== '';
        h.blocks.push({original:index + 1 + originalShift, offset:index + 1 - h.start,
          added, removed, oldNoEol:oldNoEol || undefined, newNoEol:newNoEol || undefined});
        originalShift += removed.length - added;
        offset += added - removed.length;
      }
    }
    for (const h of result) identify(h);
    return result;
  }

  // A completed turn can still be in memory, without ever passing through
  // restore(). Do not infer a manual revert while an agent write is in flight.
  function canRecover(file, review = reviews.get(activeThread)) {
    return file.persisted || (review?.completed && review.files.get(fileKey(file.path)) === file && !file.restored);
  }

  // On reload we have patch context, not a full saved copy of the user's
  // document. Recover the previous ranges only between unique, ordered anchors.
  function recoverHunks(file, model, lines) {
    const index = lineIndex(model), previous = [], hunks = [], ranges = [];
    let pos = 0;
    for (const source of pending(file)) {
      const exact = locate(model, source, index);
      let from, to;
      if (exact) {
        from = exact.start - 1;
        to = from + source.expected.length;
      } else {
        const last = source.blocks.at(-1);
        const left = source.expected.slice(0, source.blocks[0].line - source.start);
        const right = source.expected.slice(last.line - source.start + last.added);
        const anchor = expected => expected.some(line => line.trim()) &&
          locate(model, {start:0, expected, blocks:[]}, index)?.start;
        const first = anchor(left), end = anchor(right);
        if (!first || !end || first + left.length > end) return;
        from = first - 1;
        to = end - 1 + right.length;
      }
      if (from < pos) return;
      previous.push(...lines.slice(pos, from));
      const start = previous.length + 1;
      // Compare only the bounded hunk. Repeated blank lines in another
      // section of the file must not move a deletion across its anchors.
      if (!exact) {
        const changes = editRanges(source.expected, lines.slice(from, to));
        if (!changes) return;
        for (const change of changes) ranges.push({...change,
          start:previous.length + change.start, end:previous.length + change.end});
      }
      hunks.push({...source, start, blocks:source.blocks.map(b =>
        ({...b, line:b.line + start - source.start}))});
      previous.push(...source.expected);
      pos = to;
    }
    previous.push(...lines.slice(pos));
    return rebase(hunks, previous, lines, {ranges});
  }

  // Keep the editor's font and tab stops when rendering the original text.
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
    const removed = [];
    for (const [kind, lines] of parts) {
      if (!lines.length) continue;
      const text = doc.createElement('div');
      text.className = 'codex-ide-' + kind;
      if (kind === 'removed') removed.push({text, lines});
      else setZoneLines(text, lines);
      column.appendChild(text);
    }
    return {afterLineNumber, domNode, ordinal:1, suppressMouseDown:true, removed};
  }

  function setZoneLines(text, lines) {
    // An empty final line needs a line box of its own.
    text.textContent = lines.join('\n') + (lines.at(-1) === '' ? '\u200b' : '');
  }

  // Use Monaco's own wrap points and continuation indentation, just like its
  // inline diff editor. Batch all removed lines into one layout request.
  function renderRemoved(editor, blocks) {
    if (!blocks.length) return;
    const {isViewportWrapping, wrappingColumn} = editor.getLayoutInfo();
    const wrap = isViewportWrapping || wrappingColumn > 0;
    const source = wrap ? blocks.flatMap(b => b.lines) : [];
    const computer = wrap && editor._getViewModel?.()?.createLineBreaksComputer?.({
      getLineContent:line => source[line - 1], getLineInjectedText:() => null
    });
    if (!computer) {
      for (const {text, lines} of blocks) {
        if (wrap) text.style.cssText = 'white-space:break-spaces;overflow-wrap:anywhere;width:100%';
        setZoneLines(text, lines);
      }
      return;
    }
    for (let i = 1; i <= source.length; i++) computer.addRequest(i, null);
    const breaks = computer.finalize();
    let index = 0;
    for (const {text, lines} of blocks) {
      const visual = [];
      for (const line of lines) {
        const info = breaks[index++];
        if (!info) { visual.push(line); continue; }
        const indent = ' '.repeat(info.wrappedTextIndentLength);
        let start = 0;
        for (const end of info.breakOffsets) {
          visual.push((start ? indent : '') + line.slice(start, end));
          start = end;
        }
      }
      setZoneLines(text, visual);
    }
  }

  function measureTextZones(editor, zones, width) {
    if (!zones.length) return;
    renderRemoved(editor, zones.flatMap(zone => zone.removed));
    const doc = editor.getContainerDomNode().ownerDocument;
    // Measure in one layout pass before insertion. Offscreen zones are normally
    // display:none, so measuring after insertion would shift content on scroll.
    const holder = doc.createElement('div');
    holder.style.cssText = 'position:absolute;inset:0;contain:strict;visibility:hidden;pointer-events:none';
    holder.style.width = width + 'px';
    for (const zone of zones) holder.appendChild(zone.domNode);
    doc.body.appendChild(holder);
    try {
      const {isViewportWrapping, verticalScrollbarWidth} = editor.getLayoutInfo();
      for (const zone of zones) {
        zone.heightInPx = zone.domNode.offsetHeight;
        const content = zone.domNode.scrollWidth;
        if (!isViewportWrapping && content > width) zone.minWidthInPx = content + verticalScrollbarWidth;
      }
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
      .codex-ide-zone-text > .codex-ide-removed {
        white-space:pre; overflow-wrap:normal; width:max-content; min-width:100%;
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
      if ((file.persisted || file.merged || file.preview) && !index && !matches(model, source) &&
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

  function notifyEdit(threadId, review) {
    review.revision = ++revision;
    review.failed = false;
    save(threadId, review);
    if (activeThread === threadId) refresh();
    else publish(threadId);
  }

  function updateHunks(file, hunks) {
    file.initial ??= file.hunks;
    file.hunks = hunks;
    file.decisions = new Map();
    // A manually edited creation is now a text review. Undo must never
    // delete the file along with independent edits.
    file.created = false;
  }

  function canTrack(model) {
    return !model.isTooLargeForSyncing() && model.getLineCount() <= 50000 &&
      model.getValueLength() <= 4_000_000;
  }

  // One listener per text model, including split editors and background tabs.
  // Snapshots stay in memory and disappear with the model or cached review.
  function watchModel(model) {
    if (tracked.has(model)) return tracked.get(model);
    const states = new WeakMap();
    tracked.set(model, states);
    const key = fileKey(model.uri.fsPath);
    model.onDidChangeContent(event => {
      const version = model.getAlternativeVersionId();
      // VS Code also emits content changes while loading a new disk version
      // or merging an agent write. The incoming patch owns those changes.
      const reload = event.isFlush || textFiles?.files.get(model.uri)?.ignoreDirtyOnModelContentChange;
      for (const [threadId, review] of reviews) {
        const file = review.files.get(key);
        if (!file || file.syncing || review.applying) continue;
        if (reload || !canTrack(model)) {
          states.delete(file);
          continue;
        }
        const state = states.get(file);
        let changed = false;
        if (event.isUndoing || event.isRedoing) {
          for (const decision of file.decisions.values()) {
            if (decision.modelId !== model.id) continue;
            if (event.isUndoing && decision.before === version) decision.action = undefined;
            else if (event.isRedoing && decision.after === version) decision.action = decision.redo;
            else continue;
            changed = true;
          }
          const snapshot = state?.history.get(version);
          if (snapshot) {
            Object.assign(file, snapshot);
            changed = true;
          }
        }
        if (!changed && state?.hunks.length) {
          const lines = model.getLinesContent();
          const hunks = rebase(state.hunks, state.lines, lines, {event});
          if (!hunks) { states.delete(file); continue; }
          updateHunks(file, hunks);
          bindModel(file, model, lines);
        } else if (changed) bindModel(file, model);
        else continue;
        notifyEdit(threadId, review);
      }
    });
    return states;
  }

  function bindModel(file, model, lines) {
    if (file.conflict || file.deleted || file.proposals || file.syncing || !canTrack(model)) return;
    const states = watchModel(model);
    const state = states.get(file);
    if (state?.version === model.getVersionId() && state.decisions === file.decisions) return true;
    lines ??= model.getLinesContent();
    let hunks = reviewHunks(file, model).map(entry => entry.hunk);
    if (hunks.some(h => !h)) {
      if (!canRecover(file)) return;
      const recovered = recoverHunks(file, model, lines);
      if (!recovered) return;
      updateHunks(file, recovered);
      hunks = pending(file);
      const review = reviews.get(activeThread);
      if (review?.files.get(fileKey(file.path)) === file && !review.busy) notifyEdit(activeThread, review);
    }
    // Monaco can group many keystrokes into a single Undo. Retain recent
    // patch states, including an empty one, but never a history of full buffers.
    const history = state?.history ?? new Map();
    history.set(model.getAlternativeVersionId(), {hunks:file.hunks, decisions:file.decisions, created:file.created});
    if (history.size > 32) history.delete(history.keys().next().value);
    states.set(file, {lines, hunks, history, version:model.getVersionId(), decisions:file.decisions});
    return true;
  }

  function recordDecision({file, model, action, blocks, edits, before}) {
    const decision = {action};
    if (edits.length) {
      watchModel(model);
      Object.assign(decision, {before, after:model.getAlternativeVersionId(), modelId:model.id, redo:action});
    }
    for (const b of blocks) file.decisions.set(b.key, {...decision});
    if (model) {
      if (!edits.length) tracked.get(model)?.delete(file);
      bindModel(file, model);
    }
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
      const file = files.get(key)?.deleted || files.get(key)?.conflict ? undefined : files.get(key);
      if (!file && !active) return;
      header?.remove();
      header = undefined;
      active = file;
      const decorations = [], nextZones = [], textZones = [];
      rows = [];
      function addTextZone(zone) {
        // Removed lines scroll with the code. Keep preview labels and actions pinned.
        for (const row of zone.domNode.firstChild.children) {
          if (!row.classList.contains('codex-ide-removed')) rows.push(row);
        }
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
            review.applying = true;
            try {
              if (!editor.executeEdits('codex-ide.' + action, plan.edits)) return;
            } finally {
              review.applying = false;
            }
            editor.pushUndoStop();
          }
          recordDecision(plan);
          review.revision = ++revision;
          review.failed = false;
          save(activeThread, review);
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
      measureTextZones(editor, textZones, measuredWidth);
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
          const file = parse('--- a/' + path + '\n+++ b/' + path + '\n' + change.diff.slice(start), root)?.get(key);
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

  // A deletion patch has its own Undo. Only retire stale edits to files
  // removed outside the review, never dirty buffers or inaccessible files.
  async function missingFile(review, file) {
    if (file.deleted || !review.uri) return false;
    const resource = review.uri.constructor.file(file.path);
    if (textFiles.files.get(resource)?.isDirty()) return false;
    try {
      await fileService.resolve(resource);
      return false;
    } catch (error) {
      // VS Code resolve maps EntryNotFound to FileOperationResult.FILE_NOT_FOUND.
      // exists() also returns false for permission and provider errors.
      if (error.fileOperationResult !== 1 && error.code !== 'ENOENT') return false;
    }
    const root = file.root ?? review.root;
    const directoryKey = fileKey(root)?.replace(/\/$/, '');
    if (!directoryKey || !fileKey(file.path)?.startsWith(directoryKey + '/')) return false;
    try {
      const directory = await fileService.stat(review.uri.constructor.file(root));
      return directory.isDirectory && !textFiles.files.get(resource)?.isDirty();
    } catch {
      return false; // The workspace itself may be offline.
    }
  }

  function dismissPlan(file, action, model) {
    return {file, action, model, version:model?.getVersionId(), edits:[], blocks:pending(file).flatMap(h => h.blocks)};
  }

  // Refresh a restored summary even if its file hasn't been opened yet.
  // An open text model always wins over disk, including an unsaved buffer.
  async function recoverClosed(review, file) {
    if (!review.uri || !canRecover(file, review) || file.diskChecked || file.conflict || file.deleted) return;
    const resource = review.uri.constructor.file(file.path);
    if (textFiles.files.get(resource)?.textEditorModel) return;
    try {
      const stat = await fileService.stat(resource);
      if (!stat.isFile || stat.size > 4_000_000) return;
      const {value} = await textFiles.read(resource, {acceptTextOnly:true});
      const lines = value.split(/\r\n|\r|\n/);
      if (lines.length > 50000 || textFiles.files.get(resource)?.textEditorModel) return;
      const model = {getLineCount:() => lines.length, getLineContent:i => lines[i-1],
        getValueLength:() => value.length};
      if (!pending(file).every(h => matches(model, h))) return recoverHunks(file, model, lines);
    } catch {
      // Leave inaccessible files pending until a text model is available.
    }
  }

  // Wait for atomic saves and file moves to settle before checking the disk.
  function schedulePrune() {
    clearTimeout(pruneTimer);
    const threadId = activeThread, review = reviews.get(threadId);
    if (!review?.files.size || !fileService) return;
    const timer = pruneTimer = setTimeout(async () => {
      const version = review.revision;
      const current = () => timer === pruneTimer && activeThread === threadId && reviews.get(threadId) === review &&
        review.revision === version && !review.busy;
      if (!current()) return;
      const updates = [];
      for (const {file} of reviewFiles(review)) {
        const missing = await missingFile(review, file);
        if (!current()) return;
        const recovered = !missing && await recoverClosed(review, file);
        if (!current()) return;
        if (missing || recovered) updates.push({file, missing, recovered});
        else if (canRecover(file, review)) file.diskChecked = true;
      }
      if (!updates.length) return;
      for (const {file, missing, recovered} of updates) {
        const resource = review.uri.constructor.file(file.path);
        const copy = textFiles.files.get(resource);
        if (missing && !copy?.isDirty()) recordDecision(dismissPlan(file, 'keep'));
        else if (recovered && !copy?.textEditorModel) {
          updateHunks(file, recovered);
          file.diskChecked = true;
        }
      }
      notifyEdit(threadId, review);
    }, 350);
  }

  // A file creation/deletion is reversible only if the diff describes the
  // entire file. Never replace a recreated file or delete subsequent edits.
  async function fileOperation(review, file, resource, fs) {
    const root = fileKey(file.root ?? review.root)?.replace(/\/$/, '');
    const hunk = file.hunks[0], block = hunk.blocks[0];
    if (!root || !file.path.toLowerCase().startsWith(root + '/') || file.path.split('/').includes('..') ||
        file.hunks.length !== 1 || hunk.start !== 1 || hunk.blocks.length !== 1 ||
        block.offset || textFiles.files.get(resource)?.isDirty()) throw Error('File changed');
    if (file.deleted) {
      if (block.added || await fs.exists(resource)) throw Error('File already exists');
      const eol = file.deletedEol ?? '\n';
      const text = block.removed.join(eol) + (block.oldNoEol ? '' : eol);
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
        // Keeping an applied edit only accepts the current text. A stale
        // context must not block it. Dirty buffers may still need a proposal.
        const copy = textFiles.files.get(resource);
        if (action === 'keep' && !file.syncing && !file.proposals && !copy?.isDirty()) {
          plans.push(dismissPlan(file, action, copy?.textEditorModel));
          continue;
        }
        // Conflicting contexts cannot be safely undone. Keep only dismisses
        // the review and never writes the overlapping hunks.
        if (file.conflict && action === 'undo') throw Error('Overlapping changes');
        if (file.conflict || file.deleted || (file.created && action === 'undo')) {
          if (action === 'undo') operations.push(await fileOperation(review, file, resource, fs));
          plans.push(dismissPlan(file, action));
          continue;
        }
        // Resolve in the background, without opening tabs or changing focus.
        let ref;
        try {
          ref = await models.createModelReference(resource);
        } catch (error) {
          if (action !== 'keep' || !await missingFile(review, file)) throw error;
          plans.push(dismissPlan(file, action));
          continue;
        }
        references.push(ref);
        const model = ref.object.textEditorModel;
        if (!current()) return;
        syncDirty(file, model);
        if (file.syncing) await file.syncing;
        if (action === 'keep' && !file.proposals && !file.preview) {
          plans.push(dismissPlan(file, action, model));
          continue;
        }
        const hunks = reviewHunks(file, model).map(entry => entry.hunk);
        if (!hunks.length) continue; // The buffer already restored the last block.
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
        review.applying = true;
        const result = await bulk.apply(edits, {label:'Codex · ' + label, code:'codex-ide.' + action});
        if (!result.isApplied) throw Error('Workspace edit failed');
      }
      for (const plan of plans) recordDecision(plan);
      save(threadId, review);
    } catch (error) {
      review.failed = true;
      console.warn('Codex IDE review', error);
    } finally {
      review.applying = false;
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
    schedulePrune();
    for (const copy of textFiles?.files.models ?? []) {
      if (copy.resource.scheme !== 'file' || !copy.textEditorModel) continue;
      const file = files.get(fileKey(copy.resource.fsPath));
      if (file && !file.deleted) syncDirty(file, copy.textEditorModel);
    }
    refresh();
  }

  function cache(threadId, review) {
    review.revision = ++revision;
    review.uri = uri;
    reviews.delete(threadId);
    reviews.set(threadId, review);
    if (reviews.size > 12) {
      const oldest = [...reviews.keys()].find(id => id !== activeThread && id !== threadId &&
        !reviews.get(id).busy && ![...views.values()].includes(id));
      if (oldest) reviews.delete(oldest);
    }
    return review;
  }

  // PROFILE / MACHINE keeps source text local and accessible from another
  // workspace. Persist patch data only, never models or unsaved proposals.
  function save(threadId, review) {
    if (!storage || !threadId || reviews.get(threadId) !== review) return;
    try {
      const {root, turnId} = review;
      const state = {root, turnId};
      if (review.diff !== undefined && !review.completed) {
        // An interrupted turn may send a larger cumulative patch after reload.
        state.diff = review.diff;
        state.base = [...review.base.values()];
        state.actions = [];
        state.edited = [];
        for (const [key, file] of review.files) {
          if (file.initial) state.edited.push([key, file.hunks]);
          for (const h of file.hunks) for (const b of h.blocks)
            state.actions.push(file.decisions.get(b.key)?.action);
        }
      } else {
        // An empty snapshot is intentional. Don't resurrect an already
        // reviewed change from the chat history on the next hot exit.
        state.base = [...outstanding(review).values()];
      }
      const data = JSON.stringify(state, (key, value) => key === 'key' ? undefined : value);
      storage.store(storagePrefix + threadId, data, 0, 1);
    } catch (error) {
      console.warn('Codex IDE could not save review', error);
    }
  }

  function restore(threadId) {
    if (!threadId || reviews.has(threadId)) return reviews.get(threadId);
    try {
      const data = storage?.get(storagePrefix + threadId, 0);
      if (!data) return;
      const {root, turnId, diff, base:entries, actions, edited} = JSON.parse(data);
      const base = new Map();
      for (const file of entries) {
        for (const h of file.hunks) identify(h);
        base.set(fileKey(file.path), file);
      }
      const files = combine(base, diff ?? '', root);
      for (const [key, hunks] of edited ?? []) {
        for (const h of hunks) identify(h);
        if (files.has(key)) updateHunks(files.get(key), hunks);
      }
      let i = 0;
      for (const file of files.values()) {
        file.persisted = true;
        if (actions) for (const h of file.hunks) for (const b of h.blocks) {
          const action = actions[i++];
          if (action === 'keep' || action === 'undo') file.decisions.set(b.key, {action});
        }
      }
      return cache(threadId, {root, turnId, diff, base, files, completed:diff === undefined});
    } catch (error) {
      console.warn('Codex IDE could not restore review', error);
    }
  }

  function initialize(view, services) {
    if (textFiles) return;
    const {codeEditorService, contextService, textFileService, storageService, fs} = services();
    textFiles = textFileService;
    storage = storageService;
    fileService = fs;
    fileService.onDidFilesChange(event => {
      if (!uri || (!event.gotDeleted() && !event.gotAdded())) return;
      for (const file of files.values()) {
        // contains() also reports deletions of an ancestor directory.
        if (!file.deleted && event.contains(uri.constructor.file(file.path), 2, 1)) {
          schedulePrune();
          break;
        }
      }
    });
    uri = contextService.getWorkspace().folders[0]?.uri ?? view.extension.location ?? textFiles.files.models[0]?.resource;
    textFiles.files.retainResolvedContent?.();
    codeEditorService.onCodeEditorAdd(attach);
    for (const editor of codeEditorService.listCodeEditors()) attach(editor);
    storage.onDidChangeValue(0, undefined)(event => {
      if (!event.external || !event.key.startsWith(storagePrefix)) return;
      const id = event.key.slice(storagePrefix.length);
      if (!reviews.has(id) && activeThread !== id && ![...views.values()].includes(id)) return;
      reviews.delete(id);
      restore(id);
      if (activeThread === id) activate(id);
      else publish(id);
    });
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
    const session = shellTurns.get(threadId);
    if (session && !session.ending) beginShell(session);
    const previous = reviews.get(threadId);
    if (!previous?.diff || previous.completed) return;
    const root = reviewRoot(threadId, previous.turnId);
    if (!root || previous.root === root) return;
    // Replace the review so pending actions against the old paths are invalidated.
    const files = combine(previous.base, previous.diff, root, previous.files);
    if (!files) return;
    const review = cache(threadId, {...previous, root, files, failed:false, busy:false});
    save(threadId, review);
    if (activeThread === threadId) activate(threadId);
    else publish(threadId);
  }

  // A new turn can arrive without a matching completion (interrupt, reload,
  // or queued follow-up). Seal the last snapshot before accepting new diffs.
  // Keep the live file objects so pending Keep/Undo actions still apply.
  function sealTurn(threadId, review) {
    if (!review?.diff || review.completed || !review.root) return;
    review.completed = true;
    review.diff = undefined;
    review.base = undefined;
    save(threadId, review);
    if (threadId === activeThread) {
      schedulePrune();
      refresh();
    }
  }

  // Keep shell state separate until turn completion. Native notifications are
  // cumulative and may arrive after the command that changed the same file.
  const shellTurns = new Map();
  function shellFile({path, before, after}, root) {
    const split = text => !text ? [] : contentLines(text.replaceAll('\r\n', '\n').split('\n'));
    if (before?.startsWith('\uFEFF') || after?.startsWith('\uFEFF')) {
      if (!before?.startsWith('\uFEFF') || !after?.startsWith('\uFEFF')) return;
      before = before.slice(1);
      after = after.slice(1);
    }
    const a = split(before), b = split(after);
    if (a.length + b.length > 30000) return;
    // Mark an unterminated final line for Monaco, including newline-only edits.
    const tokens = (lines, text) => !lines.length || text.endsWith('\n') ? lines :
      [...lines.slice(0, -1), lines.at(-1) + '\0'];
    const edits = lineChanges(tokens(a, before), tokens(b, after));
    if (!edits?.length || edits.length > 1000) return;
    const hunks = [];
    let shift = 0;
    for (const {start, end, length} of edits) {
      const pos = start + shift, finish = pos + length;
      // Keep nearby context to validate Undo, without retaining the entire file.
      const from = Math.max(0, pos - 3), to = Math.min(b.length, finish + 3);
      let h = hunks.at(-1);
      if (!h || from > h.start - 1 + h.expected.length) {
        h = {start:from + 1, expected:[], blocks:[]};
        hunks.push(h);
      }
      h.expected.push(...b.slice(h.start - 1 + h.expected.length, to));
      h.blocks.push({original:start + 1, offset:pos - h.start + 1, added:length,
        removed:a.slice(start, end),
        oldNoEol:end > start && end === a.length && !before.endsWith('\n'),
        newNoEol:length > 0 && finish === b.length && !after.endsWith('\n')});
      shift += length - (end - start);
    }
    for (const h of hunks) identify(h);
    return {path, root, created:before === null, deleted:after === null, hunks,
      deletedEol:after === null && before?.includes('\r\n') ? '\r\n' : undefined, decisions:new Map()};
  }

  async function finishShell(state) {
    const {threadId, turnId, root} = state;
    try {
      const rows = await state.send('end');
      if (!rows?.length || shellTurns.get(threadId) !== state || state.invalid) return;
      let started = Date.now();
      const incoming = new Map();
      const prefix = fileKey(root).replace(/\/$/, '') + '/';
      for (const row of rows) {
        if (Date.now() - started > 16) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (shellTurns.get(threadId) !== state) return;
          started = Date.now();
        }
        const path = filePath(row.path), key = fileKey(path);
        if (!key?.startsWith(prefix) || path.split('/').includes('..') || state.native.has(key) ||
            textFiles.files.get(uri.constructor.file(path))?.isDirty()) continue;
        const file = shellFile({...row, path}, root);
        if (file) incoming.set(key, file);
      }
      if (!incoming.size) return;
      const current = restore(threadId);
      if (current?.busy || current?.applying || (current?.diff && !current.completed)) return;
      const base = outstanding(current);
      // Preserve editor state and decisions for files this command never touched.
      const files = new Map(current?.files);
      for (const [key, file] of mergeFiles(base, incoming)) if (incoming.has(key)) files.set(key, file);
      const review = cache(threadId, {turnId, root, files, completed:true});
      save(threadId, review);
      if (!views.size || activeThread === threadId) activate(threadId);
      else publish(threadId);
    } finally {
      if (shellTurns.get(threadId) === state) shellTurns.delete(threadId);
    }
  }

  function beginShell(state, cwd) {
    if (state.root) return;
    state.root = filePath(cwd) ?? reviewRoot(state.threadId, state.turnId);
    if (state.root) void state.send('begin', state.root);
  }

  function shellEvent(method, params, services) {
    const threadId = params?.threadId, turnId = params?.turnId ?? params?.turn?.id;
    if (!threadId) return;
    let state = shellTurns.get(threadId);
    if (method === 'thread/deleted' || method === 'turn/started') {
      if (state && turnId === state.turnId && method === 'turn/started') return;
      if (state) {
        shellTurns.delete(threadId);
        void state.send('cancel');
      }
      if (!turnId || method === 'thread/deleted') return;
      const {commands} = services();
      state = {threadId, turnId, native:new Set(), active:new Set(), send:async (op, arg, timestamp) => {
        try { return await commands.executeCommand('_codexIDE.shellReview', op, turnId, arg, timestamp); }
        catch { /* Extension disabled or reloading. Native review stays active. */ }
      }};
      shellTurns.set(threadId, state);
    }
    if (!state || state.turnId !== turnId || state.ending) return;
    beginShell(state, params.turn?.cwd);
    if (method === 'turn/completed') {
      state.ending = true;
      void finishShell(state).catch(error => console.warn('Codex IDE shell review', error));
    } else if (method === 'item/started' || method === 'item/completed') {
      const item = params.item;
      if (item?.type === 'fileChange') {
        for (const change of item.changes ?? []) {
          state.native.add(fileKey(change.path, state.root));
          if (change.kind?.move_path) state.native.add(fileKey(change.kind.move_path, state.root));
        }
      }
      if (item?.type !== 'commandExecution' || !item.id || !state.root) return;
      if (method === 'item/started' && !state.active.has(item.id)) {
        state.active.add(item.id);
        void state.send('start', item.id, params.startedAtMs);
      } else if (method === 'item/completed' && state.active.delete(item.id)) {
        void state.send('stop', item.id, params.completedAtMs);
      }
    }
  }

  function observe(view, message, services) {
    try {
      if (!isCodex(view)) return;
      // Begin retaining the saved baseline before the first turn changes a file.
      initialize(view, services);
      if (message?.hostId !== 'local') return;
      const {type, method, params} = message;
      // Relative diff headers are rooted in the thread's working directory.
      const thread = type === 'mcp-response' ? message.message?.result?.thread :
        type === 'mcp-notification' && method === 'thread/started' ? params?.thread : undefined;
      if (thread?.id) {
        if (thread.turns?.length && !reviews.has(thread.id)) {
          const restored = restore(thread.id);
          if (restored && (!views.size || activeThread === thread.id)) activate(thread.id);
        }
        rememberRoot(thread.id, thread.cwd);
      }
      if (type === 'mcp-notification' && (method === 'turn/started' || method === 'turn/completed' ||
          method === 'thread/deleted' ||
          method === 'item/started' || method === 'item/completed')) {
        try { shellEvent(method, params, services); }
        catch (error) { console.warn('Codex IDE shell review', error); }
      }
      if (method === 'thread/deleted') {
        roots.delete(params?.threadId);
        reviews.delete(params?.threadId);
        storage.remove(storagePrefix + params?.threadId, 0);
        if (params?.threadId === activeThread) activate(activeThread);
        else publish(params?.threadId);
        return;
      }
      if (type === 'mcp-notification' && (method === 'turn/started' || method === 'turn/completed')) {
        const threadId = params?.threadId, turnId = params?.turn?.id;
        if (!threadId || !turnId) return;
        const review = restore(threadId);
        if (method === 'turn/started') {
          if (review?.turnId !== turnId) sealTurn(threadId, review);
          // A text-only follow-up may never emit a diff notification.
          if (review && activeThread === threadId && files !== review.files) activate(threadId);
          else if (review) publish(threadId);
        } else if (review?.turnId === turnId) sealTurn(threadId, review);
        return;
      }
      const live = type === 'mcp-notification' && method === 'turn/diff/updated' && typeof params?.diff === 'string';
      if (!live && (!thread?.turns?.length || reviews.has(thread.id))) return;
      const threadId = live ? params.threadId : thread.id;
      const previous = live ? restore(threadId) : undefined;
      const root = reviewRoot(threadId, live ? params.turnId : undefined) ??
        (live && previous?.turnId === params.turnId ? previous?.root : undefined);
      let review;
      if (live) {
        const {turnId, diff} = params;
        const sameTurn = previous && previous.turnId === turnId;
        // Bound the amount of work on the renderer thread for generated files.
        const session = shellTurns.get(threadId);
        if (diff.length > 2_000_000 && session) session.invalid = true;
        if (diff.length > 2_000_000 || !diff.trim() || (sameTurn && (previous.completed ||
            (previous.diff === diff && previous.root === root)))) return;
        const base = sameTurn ? previous.base : outstanding(previous);
        const incoming = parse(diff, root);
        if (session?.turnId === turnId) {
          if (!incoming) session.invalid = true;
          else for (const key of incoming.keys()) session.native.add(key);
        }
        if (!incoming) return;
        const files = mergeFiles(base, incoming, sameTurn ? previous.files : undefined);
        review = {turnId, root, diff, base, files};
      } else {
        review = {root, files:restoredFiles(thread, root)};
        if (!review.files.size) return;
      }
      cache(threadId, review);
      if (live) save(threadId, review);
      // Background notifications must not replace the selected chat's decorations.
      if (!views.size || activeThread === threadId) activate(threadId);
      else publish(threadId);
    } catch (error) {
      console.warn('Codex IDE inline diff', error);
    }
  }

  observe.subscribe = (view, message, getServices) => {
    if (message?.type !== 'codex-ide-review' || !isCodex(view)) return false;
    const {threadId, path} = message;
    if (typeof threadId !== 'string') return true;
    initialize(view, getServices);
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
    restore(threadId);
    rememberRoot(threadId, message.cwd, message.turnId, message.turnCwd);
    views.set(view, threadId);
    if (activeThread !== threadId) activate(threadId);
    else {
      schedulePrune();
      publish(threadId);
    }
    return true;
  };
  return observe;
})();
