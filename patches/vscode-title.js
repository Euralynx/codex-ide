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

function codexToolbarMessage(view, msg) {
  if (msg?.type !== 'codex-ide-toolbar') return false;
  const id = view.extension?.id?.value ?? view.extension?.id;
  if (id?.toLowerCase() !== 'openai.chatgpt' || view.providedViewType !== 'chatgpt.sidebarSecondaryView') return false;
  const doc = view.element?.ownerDocument;
  codexTitleParts.get(doc)?.(view, msg.ready === true);
  return true;
}
