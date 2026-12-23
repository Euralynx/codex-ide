
function historyConfirmLabel(intl, confirmation) {
    return ideText(intl, confirmation.target ? "confirmDelete" : "confirmArchive");
}

function QuickDeleteButton({target, onRequest}) {
    const deletion = n("WoQ8");
    const scope = u.g(n("OWtl").u);
    const enabled = u._(deletion.x, target);
    const intl = p.w();
    if (!enabled) return null;
    const label = ideText(intl, "deleteChat", "threadHeader.deleteChat");
    function request(event) {
        event.preventDefault();
        event.stopPropagation();
        if (event.currentTarget.isConnected && scope.get(deletion.x, target)) onRequest({target, confirm});
    }
    async function confirm() {
        const threads = [target];
        let pending = false;
        function setPending(value) {
            pending = value;
            deletion.i(scope, threads, value);
        }
        try {
            if (!n.m?.[HISTORY_DELETE_MODULE]) await n.e(HISTORY_DELETE_CHUNK);
            if (!scope.get(deletion.x, target)) return;
            await n(HISTORY_DELETE_MODULE).deleteConfirmed(scope, {
                threads, setPending,
                // Optimistic removal can remount the row. Retry must ask again.
                onRetry:() => document.querySelector('[data-codex-quick-delete="' + target.threadId + '"]')?.click()
            });
        } catch (error) {
            console.error("CodexQuickDelete", error);
            scope.get(n("SGsN").I).danger(ideText(intl, "deleteFailed"));
        } finally {
            if (pending) setPending(false);
        }
    }
    return (0,r.jsx)(l.$, {
        type:"button", size:"3xs", uniform:true, color:"danger", variant:n("ILBz").v,
        "aria-label":label, "data-codex-quick-delete":target.threadId,
        onPointerDown:event=>event.stopPropagation(),
        onKeyDown:event=>{ if (event.key==="Enter" || event.key===" ") event.stopPropagation(); },
        onClick:request,
        children:(0,r.jsx)(n("bf6R").r5, {"aria-hidden":true})
    });
}
function quickDeleteTarget(hostId, threadId, status) {
    if (hostId !== "local" || typeof threadId !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(threadId) ||
        !["idle","error","stopped"].includes(status)) return null;
    return {hostId,threadId};
}

function historyRail(props, rail, primary, canArchive, confirmation, request, menuState) {
    const target = quickDeleteTarget(props.hostId, props.quickDeleteId, props.statusState?.type);
    if (confirmation?.target && (!canArchive || primary != null ||
        confirmation.target.threadId !== target?.threadId)) request(false);
    if (primary != null || (!props.historyMenu && !(target && rail))) return [rail, 0];
    const menu = props.historyMenu && d.createElement(props.historyMenu, {historyMenuState:menuState});
    const quickDelete = target && rail && {target, onRequest:request};
    const actions = rail ? d.cloneElement(rail, {quickDelete, historyMenu:menu}) :
        historyActions(d.createElement("div", {className:X}), null, menu);
    return [actions, Number(!!quickDelete) + Number(!!menu)];
}

function historyActions(rail, quickDelete, menu) {
    if (!quickDelete && !menu) return rail;
    const props = {style:{...rail.props.style, width:"max-content", gap:"4px"}};
    if (menu) props["data-ide-history-actions"] = "";
    return d.cloneElement(rail, props,
        quickDelete && (0,r.jsx)(QuickDeleteButton, quickDelete, quickDelete.target.threadId),
        rail.props.children,
        menu);
}
