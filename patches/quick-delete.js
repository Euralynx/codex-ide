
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
function historyActionTarget(hostId, threadId, status) {
    if (hostId !== "local" || typeof threadId !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(threadId) ||
        !["idle","error","stopped","loading"].includes(status)) return null;
    return {hostId,threadId};
}

function historyRail(props, rail, primary, canArchive, confirmation, request, menuState) {
    const status = props.statusState?.type;
    const working = status === "loading";
    const target = historyActionTarget(props.hostId, props.quickDeleteId, status);
    if (working && confirmation && (props.historyMenu || target)) request(false);
    else if (confirmation?.target && (!canArchive || primary != null ||
        confirmation.target.threadId !== target?.threadId)) request(false);
    if (props.historyMenu && confirmation) return [null, 0];
    if (primary != null || (!props.historyMenu && !(target && rail))) return [rail, 0];
    const menu = props.historyMenu && d.createElement(props.historyMenu, {historyMenuState:menuState});
    if (working && !menu) return [null, -Number(canArchive)];
    const quickDelete = !working && target && rail && {target, onRequest:request};
    const hideArchive = working && canArchive;
    const actions = rail ? d.cloneElement(rail, {quickDelete, historyMenu:menu, hideArchive}) :
        historyActions(d.createElement("div", {className:X}), null, menu);
    // The native status takes the delete slot while the turn is running.
    return [actions, Number(working || !!quickDelete) + Number(!!menu) - Number(hideArchive)];
}

function historyActions(rail, quickDelete, menu, hideArchive) {
    if (!quickDelete && !menu) return rail;
    const props = {style:{...rail.props.style, width:"max-content", gap:"4px"}};
    if (menu) props["data-ide-history-actions"] = "";
    return d.cloneElement(rail, props,
        quickDelete && (0,r.jsx)(QuickDeleteButton, quickDelete, quickDelete.target.threadId),
        hideArchive ? null : rail.props.children,
        menu);
}
