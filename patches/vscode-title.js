// Only merge the native title while a Codex sidebar has mounted its own toolbar.
// VS Code also hosts editors and other views in the same workbench window.
const codexTitleParts = new WeakMap();
function registerCodexTitlePart(part) {
  if (part.partId !== 'workbench.parts.auxiliarybar' || !part.titleArea) return;
  const doc = part.element.ownerDocument;
  const options = part.partLayout.options;
  const title = part.titleArea;
  let owner, merged = false, display, priority, timer;

  function update() {
    const active = part.getActiveComposite()?.getId();
    const next = !!owner && active === 'workbench.view.extension.codexSecondaryViewContainer';
    if (next !== merged) {
      merged = next;
      if (merged) {
        display = title.style.display;
        priority = title.style.getPropertyPriority('display');
        title.style.setProperty('display', 'none', 'important');
        part.partLayout.options = {...options, hasTitle:false};
      } else {
        title.style.setProperty('display', display, priority);
        part.partLayout.options = options;
      }
      const size = part.getRelayoutDimension(), pos = part.contentPosition;
      if (size && pos) part.layout(size.width, size.height, pos.top, pos.left);
    }
  }

  function release(view) {
    if (view !== owner) return;
    clearTimeout(timer);
    // A route transition replaces the home header with the thread header.
    timer = setTimeout(() => { owner = undefined; update(); }, 100);
  }

  codexTitleParts.set(doc, (view, ready) => {
    if (!ready) return release(view);
    clearTimeout(timer);
    if (owner !== view) {
      owner = view;
      view._mountDisposables.add({dispose:() => release(view)});
    }
    update();
  });
  part._register(part.onDidPaneCompositeOpen(update));
  part._register(part.onDidPaneCompositeClose(update));
  part._register({dispose() {
    clearTimeout(timer);
    codexTitleParts.delete(doc);
  }});
}

async function openCodexWorkspace(view, cwd, {host, workspace, fs, notifications}) {
  if (typeof cwd !== 'string' || cwd.includes('\0')) return;
  const path = cwd.replaceAll('\\', '/').replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '');
  if (!/^(?:[a-z]:\/|\/\/(?![.?]\/)[^/]+\/[^/]+)/i.test(path)) return;
  try {
    const current = workspace.getWorkspace();
    const uri = current.folders[0]?.uri ?? view.extension.location;
    const folderUri = uri.constructor.file(path);
    // Avoid reloading the chat when this folder is already open on its own.
    if (workspace.isCurrentWorkspace(folderUri)) return;
    const stat = await fs.stat(folderUri);
    if (!stat.isDirectory) {
      const labels = CODEX_WORKSPACE_LABELS;
      const lang = /^zh\b/i.test(globalThis._VSCODE_NLS_LANGUAGE) ? 'zh' : 'en';
      throw Error(labels.notDirectory[lang].replace('{path}', () => folderUri.fsPath));
    }
    await host.openWindow([{folderUri}], {forceReuseWindow:true, remoteAuthority:null});
  } catch (error) {
    notifications.error(error);
  }
}

function codexToolbarMessage(view, msg, getServices) {
  if (msg?.type !== 'codex-ide-toolbar' && msg?.type !== 'codex-ide-open-workspace') return false;
  const id = view.extension?.id?.value ?? view.extension?.id;
  if (id?.toLowerCase() !== 'openai.chatgpt') return false;
  if (msg.type === 'codex-ide-open-workspace') {
    void openCodexWorkspace(view, msg.cwd, getServices());
    return true;
  }
  if (view.providedViewType !== 'chatgpt.sidebarSecondaryView') return false;
  const doc = view.element?.ownerDocument;
  codexTitleParts.get(doc)?.(view, msg.ready === true);
  return true;
}
