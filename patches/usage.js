// Each composer provides its own turn state, including when the picker is memoized.
const quotaReact = n("PsLZ"), quotaLimits = n("F9Qp");
const CodexUsageActive = quotaReact.createContext(false);
const codexPortal = n("vuOj").createPortal;

const codexFastModeStyle = `
  [data-composer-navigation-target=reasoning]:not([data-daybreak-animation]) {
    &[data-selected-reasoning-effort=ultra] {--ide-bolt-color:${codexOrbitColor('ultra')}}

    svg[class*="ModelPickerTriggerInlineModeIcon-"][viewBox="0 0 24 24"]:not([data-daybreak-indicator]) {
      color:var(--ide-bolt-color, light-dark(#0876d4, #60b5ff));
    }
  }
`;

function CodexFastMode() {
  return quotaReact.createElement('style', null, codexFastModeStyle);
}

function codexQuotaRows(status) {
  const limits = status?.rate_limit;
  if (!limits) return [];
  const buckets = [limits.primary_window, limits.secondary_window];
  const rows = [];
  for (const [minutes, label] of [[300, '5h'], [10080, '7d']]) {
    const bucket = buckets.find(b => quotaLimits.D(b?.limit_window_seconds / 60, minutes));
    if (!Number.isFinite(bucket?.used_percent)) continue;
    const remaining = Math.round(quotaLimits.r(bucket.used_percent));
    const date = bucket.reset_at > 0 ? quotaLimits.t(bucket.reset_at) : null;
    const pad = value => String(value).padStart(2, '0');
    let reset = '—';
    if (Number.isFinite(date?.getTime())) {
      reset = label === '5h' ? pad(date.getHours()) + ':' + pad(date.getMinutes())
        : (date.getMonth() + 1) + '/' + date.getDate();
    }
    rows.push({label, remaining, reset});
  }
  return rows;
}

const codexUsageStyle = `
  /* Only replace the contents of the tooltip attached to the model picker. */
  [data-radix-popper-content-wrapper]:has([data-codex-quota-tip]),
  [role="tooltip"]:has([data-codex-quota-tip]),
  [role="tooltip"]:has([data-codex-quota-tip]) * {pointer-events:none !important}
  [role="tooltip"]:has(> [data-codex-quota-tip]) > :not([data-codex-quota-tip]) {
    display:none !important;
  }
  [data-codex-quota-tip] {
    display:grid; grid-template-columns:auto auto auto; align-items:center;
    gap:5px 14px; font-variant-numeric:tabular-nums; white-space:nowrap; text-align:left;
  }
  [data-codex-quota-tip] .quota-value {display:flex; align-items:center; gap:4px; font-weight:600}
  [data-codex-quota-tip] .quota-reset {text-align:right; opacity:.8}
  [data-codex-quota-tip] .quota-value svg {flex:none; opacity:.9}
  button:has(> [data-codex-rim]) {position:relative}
  /* Resolve the footer's calc() to a length before passing it to overflow-clip-margin. */
  @property --ide-spark-space {syntax:"<length>"; inherits:false; initial-value:0px}
  button > [data-codex-rim] {
    position:absolute; inset:0; pointer-events:none !important;
    /* Keep the glow in the footer padding without extending the composer's scroll area. */
    --ide-spark-space:var(--stacked-footer-bottom, var(--spacing-composer-footer-bottom, 0px));
    overflow:clip; overflow-clip-margin:var(--ide-spark-space);
  }
  [data-codex-rim] > [data-codex-orbit] {
    position:absolute; inset:0; width:100%; height:100%; max-width:none;
    pointer-events:none; overflow:visible;
  }
  [data-codex-rim] > .quota-fuse {
    position:absolute; width:40px; height:40px; max-width:none; pointer-events:none;
  }
  @media (prefers-reduced-motion:reduce) {
    [data-codex-rim] > .quota-fuse {display:none}
  }
`;

// Start at twelve o'clock and trace the actual button clockwise, including icon-only mode.
function codexOrbit(width, height, inset) {
  const x = width / 2, y = height / 2, r = Math.min(x, y) - inset;
  const right = width - inset, bottom = height - inset;
  return 'M' + x + ' ' + inset + ' H' + (right - r) +
    ' a' + r + ' ' + r + ' 0 0 1 0 ' + (2 * r) +
    ' H' + (inset + r) + ' a' + r + ' ' + r + ' 0 0 1 0 ' + (-2 * r) + ' Z';
}

// A wider underlay keeps the weekly limit visible even when the 5h arc is longer.
function codexQuotaLayers([primary, week]) {
  return [
    week ? {...week, width:3.6, opacity:.38} : {remaining:100, width:1.6, opacity:.2},
    {...primary, width:1.6, opacity:1}
  ];
}

function codexQuotaRing(rows, path) {
  return codexQuotaLayers(rows).map(({label, remaining, width, opacity}) =>
    quotaReact.createElement('path', {key:label ?? 'track', 'data-window':label,
      d:path, pathLength:100, strokeWidth:width, opacity:remaining > 0 ? opacity : 0,
      strokeDasharray:remaining + ' 100', strokeDashoffset:remaining - 100}));
}

function codexOrbitColor(effort) {
  return effort === 'ultra'
    ? 'var(--color-text-chat-accent-purple, light-dark(#7e14d0,#c8a4fb))'
    : 'light-dark(#1769dc,#55acff)';
}

// The rim is the fuse. Sample its real SVG geometry once per size or quota
// change, so the heat follows the curve even at the two ends of a pill.
function startCodexBurn(canvas, track, remaining, effort) {
  // Keep the same footprint at every level. Vary flicker, reach and spark density.
  const power = ({low:.2, medium:.4, high:.6, xhigh:.8, ultra:1})[effort] ?? .4;
  const reach = .45 + .75 * power;
  const [edge, glow, flare, core] = effort === 'ultra'
    ? ['#8437fa', '#b372ff', '#d9aaff', '#f5eaff']
    : ['#1262ff', '#3da2ff', '#80dfff', '#e5faff'];
  const win = canvas.ownerDocument.defaultView;
  const ctx = canvas.getContext('2d');
  if (!ctx || !track) return;
  const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
  const length = track.getTotalLength();
  const head = length * (1 - remaining / 100);
  const at = d => track.getPointAtLength((head + d + length) % length);
  const origin = at(0), a = at(-.5), b = at(.5);
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const trail = new Path2D();
  for (let i = -13; i <= 3; i += .5) {
    const point = at(i), x = point.x - origin.x, y = point.y - origin.y;
    trail.lineTo(x * cos + y * sin, y * cos - x * sin);
  }
  const scale = Math.max(2, Math.min(3, win.devicePixelRatio));
  canvas.width = canvas.height = Math.round(40 * scale);
  canvas.style.left = (origin.x - 20) + 'px';
  canvas.style.top = (origin.y - 20) + 'px';
  ctx.setTransform(canvas.width / 40, 0, 0, canvas.height / 40, canvas.width / 2, canvas.height / 2);
  ctx.rotate(angle);
  ctx.lineCap = 'round';
  const heat = ctx.createLinearGradient(-13, 0, 3, 0);
  heat.addColorStop(0, edge + '00');
  heat.addColorStop(.38, edge + '73');
  heat.addColorStop(.65, glow);
  heat.addColorStop(.81, core);
  heat.addColorStop(1, flare + '00');
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 9);
  halo.addColorStop(0, flare);
  halo.addColorStop(.25, glow + 'cf');
  halo.addColorStop(.58, edge + '42');
  halo.addColorStop(1, edge + '00');

  let frame, last, nextBurst;
  const sparks = [];
  function draw(ms) {
    frame = win.requestAnimationFrame(draw);
    if (ms - last < 1000 / 40) return;
    last = ms;
    const t = ms / 1000 * (.55 + .75 * power);
    const pulse = .55 + .22 * Math.sin(14 * t) + .14 * Math.sin(33 * t) + .09 * Math.sin(52 * t);
    ctx.clearRect(-30, -30, 60, 60);
    ctx.strokeStyle = heat;
    ctx.lineWidth = 1.45 + reach * (.25 + .45 * pulse);
    ctx.stroke(trail);
    ctx.save();
    ctx.scale(.65 + reach * (.55 + .22 * pulse), reach * (.6 + .32 * pulse));
    ctx.fillStyle = halo;
    ctx.fillRect(-9, -9, 18, 18);
    ctx.restore();

    // Draw short tongues of hot gas in the local outward direction.
    for (let i = 0; i < 3; i++) {
      const age = (t * (3.3 + i * .41) + i / 3) % 1;
      const lift = Math.sin(Math.PI * age);
      const x = -age * (3 + 2 * Math.sin(t * 9 + i)) + Math.sin(t * 13 + i * 3) * 1.6;
      const y = -(1.3 + 4.6 * age + 1.8 * pulse) * lift * reach;
      ctx.beginPath();
      ctx.moveTo(-3, 0);
      ctx.quadraticCurveTo(-1.2, y * .45, x, y);
      ctx.quadraticCurveTo(0, y * .38, 1.6, 0);
      ctx.fillStyle = i === 0 ? glow + 'cd' : flare + 'bf';
      ctx.fill();
    }
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.ellipse(-.3, 0, 1 + reach * (.45 + pulse), .65 + reach * pulse * .52, 0, 0, Math.PI * 2);
    ctx.fill();

    // Stagger small sprays. Drag shortens each streak as its ember cools.
    if (ms >= nextBurst) {
      nextBurst = ms + (70 + Math.random() * 130) / (.36 + 1.18 * power);
      for (let i = 0, count = Math.random() < .55 * power ? 3 : 1; i < count; i++) {
        sparks.push({birth:ms, life:300 + Math.random() * 250,
          vx:(Math.random() * 18 - 12) * reach, vy:-(5 + Math.random() * 7) * reach});
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i], age = (ms - s.birth) / s.life;
      if (age >= 1) { sparks.splice(i, 1); continue; }
      const travel = age * (2 - age);
      const x = s.vx * travel + sin * age * age * 3;
      const y = s.vy * travel + cos * age * age * 3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - s.vx * .28 * (1 - age), y - s.vy * .28 * (1 - age));
      ctx.globalAlpha = (1 - age) ** 1.15;
      ctx.lineWidth = 1.1 - age * .65;
      ctx.strokeStyle = age < .17 ? flare : glow;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  function stop() {
    win.cancelAnimationFrame(frame);
    ctx.clearRect(-30, -30, 60, 60);
    sparks.length = 0;
  }
  function sync() {
    stop();
    if (motion.matches || canvas.ownerDocument.hidden) return;
    last = -Infinity;
    nextBurst = 0;
    frame = win.requestAnimationFrame(draw);
  }
  sync();
  motion.addEventListener('change', sync);
  canvas.ownerDocument.addEventListener('visibilitychange', sync);
  return () => {
    stop();
    motion.removeEventListener('change', sync);
    canvas.ownerDocument.removeEventListener('visibilitychange', sync);
  };
}

function CodexModelOrbit({width, height, rows, active, effort}) {
  const el = quotaReact.createElement;
  const path = codexOrbit(width, height, rows.length > 1 ? 1.8 : .9);
  const ring = codexQuotaRing(rows, path);
  const orbit = quotaReact.useRef(null);
  const canvas = quotaReact.useRef(null);
  const {remaining} = rows[0];
  quotaReact.useLayoutEffect(() => {
    if (active) return startCodexBurn(canvas.current, orbit.current.lastElementChild, remaining, effort);
  }, [active, path, remaining, effort]);
  return el(quotaReact.Fragment, null,
    el('svg', {ref:orbit, 'data-codex-orbit':'', 'aria-hidden':true, focusable:false,
      fill:'none', stroke:'currentColor', strokeLinecap:'round',
      style:{color:codexOrbitColor(effort)}}, ring),
    active && el('canvas', {ref:canvas, className:'quota-fuse', 'aria-hidden':true}));
}

// Keep native positioning and open/close timing. Leave the keyboard binding intact.
function CodexQuotaTip({button, rows}) {
  const intl = n('Wm8S').w();
  const [tip, setTip] = quotaReact.useState(null);
  quotaReact.useLayoutEffect(() => {
    const doc = button.ownerDocument;
    const win = doc.defaultView;
    let frame;
    const sync = () => {
      win.cancelAnimationFrame(frame);
      const ids = button.getAttribute('aria-describedby')?.split(/\s+/) ?? [];
      const find = () => ids.map(id => doc.getElementById(id))
        .find(node => node?.getAttribute('role') === 'tooltip');
      const node = find();
      setTip(node ?? null);
      // The tooltip can mount one frame after its trigger receives the ID.
      if (ids.length && !node) frame = win.requestAnimationFrame(() => setTip(find() ?? null));
    };
    const observer = new MutationObserver(sync);
    observer.observe(button, {attributes:true, attributeFilter:['aria-describedby']});
    sync();
    return () => { observer.disconnect(); win.cancelAnimationFrame(frame); };
  }, [button]);
  if (!tip) return null;
  const el = quotaReact.createElement;
  const items = rows.map(row =>
    el(quotaReact.Fragment, {key:row.label},
      el('span', null, ideText(intl, row.label === '7d' ? 'oneWeek' : 'fiveHours')),
      el('span', {className:'quota-value'},
        codexUsagePaths.length > 0 && el('svg', {width:16, height:16, viewBox:'0 0 16 16',
          'aria-hidden':true, fill:'currentColor', fillRule:'evenodd'},
          codexUsagePaths.map((d, key) => el('path', {key, d}))),
        row.remaining + '%'),
      el('span', {className:'quota-reset'}, row.reset)));
  return codexPortal(el('div', {'data-codex-quota-tip':'', dir:'ltr'}, items), tip);
}

function CodexUsage() {
  const rows = codexQuotaRows(n("fo2r").y(n("gPv1").Q));
  const active = quotaReact.useContext(CodexUsageActive);
  const anchor = quotaReact.useRef(null);
  const [target, setTarget] = quotaReact.useState(null);
  const visible = rows.length > 0;
  quotaReact.useLayoutEffect(() => {
    if (!visible) return;
    const host = anchor.current;
    const rim = host.ownerDocument.createElement('span');
    rim.setAttribute('data-codex-rim', '');
    rim.setAttribute('aria-hidden', 'true');
    let button;
    const measure = () => {
      const width = button?.clientWidth, height = button?.clientHeight;
      const effort = button?.getAttribute('data-selected-reasoning-effort');
      setTarget(prev => {
        if (!width || !height) return null;
        if (prev?.button === button && prev.rim === rim && prev.width === width && prev.height === height
            && prev.effort === effort) return prev;
        return {button, rim, width, height, effort};
      });
    };
    const resize = new ResizeObserver(measure);
    // Switching levels need not change either the button size or its text.
    const selection = new MutationObserver(measure);
    // Codex may replace the trigger on model change. Watch only this picker's wrapper.
    const bind = () => {
      const next = host.nextElementSibling?.querySelector('button[data-composer-navigation-target="reasoning"]');
      if (button !== next) {
        resize.disconnect();
        selection.disconnect();
        rim.remove();
        button = next;
        if (button) {
          resize.observe(button);
          selection.observe(button, {attributeFilter:['data-selected-reasoning-effort']});
        }
        measure();
      }
      // A label-to-icon transition can replace the button's entire content.
      if (button && rim.parentElement !== button) button.append(rim);
    };
    const observer = new MutationObserver(bind);
    observer.observe(host.parentElement, {childList:true, subtree:true});
    bind();
    return () => { observer.disconnect(); selection.disconnect(); resize.disconnect(); rim.remove(); };
  }, [visible]);
  if (!visible) return null;
  const el = quotaReact.createElement;
  return el('span', {ref:anchor, hidden:true},
    el('style', null, codexUsageStyle),
    target && el(CodexQuotaTip, {button:target.button, rows}),
    target && codexPortal(el(CodexModelOrbit, {...target, rows, active}), target.rim));
}
