// Installed inside the webview mount method. Only accept local resources.
function installCodexDrop(view, container) {
  const id = view.extension?.id?.value ?? view.extension?.id;
  if (typeof id === 'string' ? id.toLowerCase() !== 'openai.chatgpt'
    : !view.providedViewType?.startsWith('chatgpt.')) return;

  function pathsFrom(data, explorer = false) {
    const paths = new Map();
    const add = path => {
      if (typeof path === 'string' && /^(?:[a-z]:[\\/]|\\\\)/i.test(path) && !path.includes('\0') && !paths.has(path.toLowerCase()))
        paths.set(path.toLowerCase(), path);
    };
    function addUri(raw) {
      try {
        if (typeof raw !== 'string' || !/^file:\/\//i.test(raw)) return;
        const url = new URL(raw);
        const file = decodeURIComponent(url.pathname).replaceAll('/', '\\');
        add(url.hostname ? '\\\\' + url.hostname + file : file.slice(1));
      } catch {}
    }
    if (explorer) {
      // Explorer provides local paths while dragstart still owns the data store.
      try {
        const files = JSON.parse(data.getData('codefiles') || '[]');
        if (Array.isArray(files)) files.forEach(add);
      } catch {}
      if (paths.size) return [...paths.values()];
    }
    try {
      const resources = JSON.parse(data.getData('resourceurls') || '[]');
      if (Array.isArray(resources)) resources.forEach(addUri);
    } catch {}
    if (!paths.size) {
      for (const type of ['application/vnd.code.uri-list', 'text/uri-list']) {
        const list = data.getData(type);
        if (list) list.split(/\r?\n/).forEach(addUri);
        if (paths.size) break;
      }
    }
    if (!explorer && !paths.size) for (const file of data.files || []) {
      try { add(globalThis.vscode?.webUtils?.getPathForFile?.(file)); } catch {}
    }
    return [...paths.values()];
  }

  let explorerPaths, timer, lastHover = -Infinity;
  const pending = [];
  function scheduleDrops(delay) {
    host.clearTimeout(timer);
    timer = host.setTimeout(() => {
      for (const message of pending.splice(0)) {
        if (view.element && container.isConnected) void view.postMessage(message);
      }
    }, delay);
  }
  function finish() {
    explorerPaths = undefined;
    lastHover = -Infinity;
    // Release the native drag loop before the composer takes keyboard focus.
    if (pending.length) scheduleDrops(0);
  }
  function start(event) {
    if (!event.isTrusted) return;
    finish();
    if (event.dataTransfer && event.target.closest?.('.explorer-folders-view')) {
      const paths = pathsFrom(event.dataTransfer, true);
      if (paths.length) explorerPaths = paths;
    }
  }
  function handle(event) {
    const data = event.dataTransfer, frame = view.element;
    if (!event.isTrusted || !frame || !data || !container.contains(event.target)) return;
    if (!explorerPaths && !Array.from(data.types).some(type =>
      ['resourceurls','application/vnd.code.uri-list','text/uri-list','files'].includes(type.toLowerCase()))) return;
    const rect = frame.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width, y = (event.clientY - rect.top) / rect.height;
    if (!(x >= 0 && x < 1 && y >= 0 && y < 1)) return;
    const drop = event.type === 'drop';
    const paths = drop ? explorerPaths ?? pathsFrom(data) : [];
    if (drop && !paths.length) return;
    event.preventDefault();
    event.stopPropagation();
    const message = {type:'local-codex-file-drop-v1', x, y, drop, paths};
    if (!drop) {
      data.dropEffect = 'copy';
      if (event.timeStamp - lastHover < 50) return;
      lastHover = event.timeStamp;
      void view.postMessage(message);
      return;
    }
    view._stopBlockingIframeDragEvents();
    pending.push(message);
    // External drops have no local dragend. A removed tree row can also miss it.
    scheduleDrops(explorerPaths ? 120 : 0);
    explorerPaths = undefined;
  }

  const events = ['dragenter', 'dragover', 'drop'];
  host.addEventListener('dragstart', start);
  host.addEventListener('dragend', finish, true);
  host.addEventListener('pointerdown', finish, true);
  for (const type of events) host.addEventListener(type, handle, true);
  return () => {
    host.clearTimeout(timer);
    host.removeEventListener('dragstart', start);
    host.removeEventListener('dragend', finish, true);
    host.removeEventListener('pointerdown', finish, true);
    for (const type of events) host.removeEventListener(type, handle, true);
  };
}

// VS Code remounts a webview when it moves between editor groups or windows.
const disposeDrop = installCodexDrop(this, container);
if (disposeDrop) {
  const view = this;
  codexSelectionTargets.set(container, view);
  container.setAttribute('data-codex-selection-target', '');
  this._mountDisposables.add({
    dispose() {
      if (codexSelectionTargets.get(container) === view) {
        codexSelectionTargets.delete(container);
        container.removeAttribute('data-codex-selection-target');
      }
      disposeDrop();
    }
  });
}
