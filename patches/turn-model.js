// Read the response's own settings so changing the picker leaves history intact.
function codexTurnModelActions(turn) {
  const params = turn?.params;
  const settings = params?.collaborationMode?.settings;
  const reroute = turn?.items?.findLast?.(item => item?.type === 'modelRerouted');
  const model = reroute?.toModel || settings?.model || params?.model;
  if (typeof model !== 'string' || !model.trim()) return;

  const title = value => value.replace(/[-_\s]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
  const name = title(model.trim().replace(/^gpt[-_\s]*/i, ''));
  const effort = settings?.reasoning_effort ?? params?.effort;
  const level = effort === 'xhigh' ? 'Extra High' : typeof effort === 'string' ? title(effort) : '';
  return [(0,s.jsx)('span', {
    'data-codex-turn-model':'',
    className:'ms-1.5 min-w-0 truncate text-xs text-tertiary',
    dir:'ltr',
    children:level ? name + ' ' + level : name
  }, 'codex-turn-model')];
}
