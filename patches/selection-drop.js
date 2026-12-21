// Monaco captures the pointer during text drags, so the event target stays in the editor.
const codexSelectionTargets = new WeakMap();

// Keep pointer capture in Monaco while crossing the Codex iframe. VS Code
// resets the iframe's inline pointer-events style during mouse movement.
function beginCodexSelectionDrag(doc) {
  if (!doc.querySelector('[data-codex-selection-target]')) return;
  const host = doc.defaultView;
  const style = doc.createElement('style');
  style.textContent = '[data-codex-selection-target] > iframe {pointer-events:none!important}';
  doc.head.append(style);
  const events = ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerdown', 'keydown'];
  function finish(event) {
    if (event.type === 'keydown' && ['Alt','Control','Meta','Shift'].includes(event.key)) return;
    style.remove();
    for (const type of events) host.removeEventListener(type, finish, true);
    host.removeEventListener('blur', finish);
  }
  for (const type of events) host.addEventListener(type, finish, true);
  host.addEventListener('blur', finish);
}

function routeCodexSelectionDrag(editor, mouse, drop) {
  const event = mouse.event?.browserEvent;
  if (!event?.isTrusted) return false;
  const doc = editor.getDomNode()?.ownerDocument;
  const {clientX, clientY} = event;
  let node = doc?.elementFromPoint(clientX, clientY);
  while (node && !codexSelectionTargets.has(node)) node = node.parentElement;
  if (!node) return false;
  const view = codexSelectionTargets.get(node);
  const frame = view.element;
  if (!frame || !node.contains(frame)) return false;
  const rect = frame.getBoundingClientRect();
  const x = (clientX - rect.left) / rect.width, y = (clientY - rect.top) / rect.height;
  if (!(x >= 0 && x < 1 && y >= 0 && y < 1)) return false;

  const uri = editor.getModel()?.uri;
  const range = editor.getSelection();
  if (uri?.scheme !== 'file' || !range || range.isEmpty()) return false;
  // A selection ending at column 1 excludes the last line, as in Add to Chat.
  const {startLineNumber:startLine, endLineNumber:last, endColumn} = range;
  const endLine = last > startLine && endColumn === 1 ? last - 1 : last;
  const selection = drop ? {fsPath:uri.fsPath, startLine, endLine} : undefined;
  void view.postMessage({type:'local-codex-file-drop-v1', x, y, drop, paths:[], selection});
  return true;
}
