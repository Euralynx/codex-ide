// Installed inside the webview mount method. Only accept local resources.
function codexDropHandler(view, container) {
  const id = view.extension?.id?.value ?? view.extension?.id;
  if (typeof id === 'string' ? id.toLowerCase() !== 'openai.chatgpt'
    : !view.providedViewType?.startsWith('chatgpt.')) return;

  function pathsFrom(data) {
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
    if (!paths.size) for (const file of data.files || []) {
      try { add(globalThis.vscode?.webUtils?.getPathForFile?.(file)); } catch {}
    }
    return [...paths.values()];
  }

  return event => {
    const data = event.dataTransfer, frame = view.element;
    if (!event.isTrusted || !frame || !data || !container.contains(event.target)) return;
    const types = Array.from(data.types, type => type.toLowerCase());
    if (!types.some(type => ['resourceurls','application/vnd.code.uri-list','text/uri-list','files'].includes(type))) return;
    const rect = frame.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width, y = (event.clientY - rect.top) / rect.height;
    if (!(x >= 0 && x < 1 && y >= 0 && y < 1)) return;
    const drop = event.type === 'drop';
    const paths = drop ? pathsFrom(data) : [];
    if (drop && !paths.length) return;
    event.preventDefault();
    event.stopPropagation();
    if (drop) view._stopBlockingIframeDragEvents();
    else data.dropEffect = 'copy';
    void view.postMessage({type:'local-codex-file-drop-v1', x, y, drop, paths});
  };
}

// VS Code remounts a webview when it moves between editor groups or windows.
const handle = codexDropHandler(this, container);
if (handle) {
  const view = this;
  codexSelectionTargets.set(container, view);
  container.setAttribute('data-codex-selection-target', '');
  const events = ['dragenter', 'dragover', 'drop'];
  for (const type of events) host.addEventListener(type, handle, true);
  this._mountDisposables.add({
    dispose() {
      if (codexSelectionTargets.get(container) === view) {
        codexSelectionTargets.delete(container);
        container.removeAttribute('data-codex-selection-target');
      }
      for (const type of events) host.removeEventListener(type, handle, true);
    }
  });
}
