
/* CodexQuickDelete 1.0 — scoped to the Cursor local history row. */
function QuickDeleteButton({target}) {
    const deletion = n("WoQ8");
    const scope = u.g(x.u);
    const enabled = u._(deletion.x, target);
    const intl = p.w();
    const opening = d.useRef(false);
    if (!enabled) return null;
    const label = intl.formatMessage({id:"threadHeader.deleteChat", defaultMessage:"Delete"});
    async function request(event) {
        event.preventDefault();
        event.stopPropagation();
        const button = event.currentTarget;
        if (opening.current || !button.isConnected || !scope.get(deletion.x, target)) return;
        opening.current = true;
        try {
            // The standard Codex dialog owns confirmation, navigation, error handling and deletion.
            await deletion.C(scope, [target], {returnFocusTo:button});
        } catch (error) {
            console.error("CodexQuickDelete", error);
            scope.get(n("SGsN").I).danger("无法打开删除确认窗口，请重新加载 Cursor 后再试。");
        } finally {
            setTimeout(() => {opening.current = false}, 450);
        }
    }
    return (0,r.jsx)(l.$, {
        type:"button", size:"3xs", uniform:true, color:"danger", variant:L.v,
        title:label, "aria-label":label, "data-codex-quick-delete":"1",
        onPointerDown:eu, onKeyDown:es, onClick:request,
        children:(0,r.jsx)(m.r5, {"aria-hidden":true})
    });
}
function quickDeleteTarget(hostId, threadId, status) {
    if (hostId !== "local" || typeof threadId !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(threadId) ||
        !["idle","error","stopped"].includes(status)) return null;
    return {hostId,threadId};
}

function quickDeletePair(rail, target) {
    if (!target) return rail;
    const props = {style:{...rail.props.style, width:"max-content", gap:"4px"}};
    // Keep Archive at its original right edge. The new action is on the left.
    return d.cloneElement(rail, props,
        (0,r.jsx)(QuickDeleteButton, {target}, target.threadId),
        rail.props.children);
}
