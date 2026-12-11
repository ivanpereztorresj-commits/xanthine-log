'use strict';
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);   // Object.hasOwn needs iOS 15.4
const H = 3600000, KEY = 'xanthine-log-v1';
const $ = s => document.querySelector(s);
const SUBSTANCES = [
  { key: 'caf', conc: 'cafL', name: 'Caffeine', gut: 'gutCaf' },
  { key: 'px', conc: 'pxL', name: 'Paraxanthine' },
  { key: 'tb', conc: 'tbL', name: 'Theobromine', gut: 'gutTb' },
  { key: 'tp', conc: 'tpL', name: 'Theophylline' },
];
// per unit: caffeine and theobromine in mg
const ITEMS = {
  cocoa:    { name: 'Cocoa', unit: 'Spoons', one: 'spoon', qty: 2, minutes: 60, per: s => [2.3 * s.spoon, 20.57 * s.spoon] },
  decaf:    { name: 'Decaf', unit: 'Cups (250 ml)', one: 'cup', qty: 1, minutes: 60, per: () => [10, 0] },
  coffee:   { name: 'Filter coffee', unit: 'Cups (250 ml)', one: 'cup', qty: 1, minutes: 30, per: () => [140, 0] },
  espresso: { name: 'Espresso', unit: 'Shots (60 ml)', one: 'shot', qty: 1, minutes: 5, per: () => [80, 0] },
  blacktea: { name: 'Black tea', unit: 'Cups (220 ml)', one: 'cup', qty: 1, minutes: 20, per: () => [50, 4] },
  greentea: { name: 'Green tea', unit: 'Cups (220 ml)', one: 'cup', qty: 1, minutes: 20, per: () => [22, 2] },
};

let state = { entries: [], settings: null, last: {} };
try { state = Object.assign(state, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* start empty */ }
const defaults = { weight: 70, speed: 'all', bed: '23:00', spoon: 2.5 };
const settings = () => state.settings || defaults;
function store() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { alert('Could not save on this phone. Free some space, or leave private browsing.'); }
}

/* ---------- simulation ---------- */
const worker = new Worker('worker.js');
let result = null, job = 0, computedAt = 0;
function recompute() {
  computedAt = Date.now();
  worker.postMessage({ id: ++job, entries: state.entries, settings: settings(), now: computedAt });
}
worker.onmessage = ({ data }) => { if (data.id === job) { result = data; draw(); } };

function at(key, ms, band = 'mid') {
  const t = result.times, a = result.series[key][band], h = (ms - result.start) / H;
  let lo = 0, hi = t.length - 1;
  if (h <= t[0]) return a[0];
  if (h >= t[hi]) return a[hi];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= h) lo = m; else hi = m; }
  return a[lo] + (a[hi] - a[lo]) * (h - t[lo]) / (t[hi] - t[lo]);
}
const fmt = v => v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v >= 0.995 ? v.toFixed(1) : v.toFixed(2);
const clock = ms => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayName = ms => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });

function nextBedtime(now) {
  const [h, m] = settings().bed.split(':').map(Number);
  const d = new Date(now); d.setHours(h, m, 0, 0);
  // an early-morning bedtime belongs to the night that follows the day
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/* ---------- screen ---------- */
function draw() {
  const now = Date.now();
  $('#clock').textContent = new Date(now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) + ', ' + clock(now);
  if (!result) return;
  $('#tiles').innerHTML = SUBSTANCES.map(s => {
    const gut = s.gut ? at(s.gut, now) : 0;
    return `<div class="tile"><div class="name"><span class="dot" style="background:var(--${s.key})"></span>${s.name}</div>
      <div class="big" data-k="${s.key}">${fmt(at(s.key, now))}<small>mg</small></div>
      <div class="sub">${fmt(at(s.key, now, 'lo'))}–${fmt(at(s.key, now, 'hi'))} mg · ${fmt(at(s.conc, now))} mg/L</div>
      ${gut >= 0.5 ? `<div class="sub">+ ${fmt(gut)} mg still being absorbed</div>` : ''}</div>`;
  }).join('');
  const bed = nextBedtime(now), ref = result.sleepRef;
  const NAME = { ado: 'Combined', a1: 'A1', a2a: 'A2A' };
  const row = k => { const b = at(k, bed); return `<tr class="${k}"><th>${NAME[k]}</th><td>${at(k, now).toFixed(1)}%</td>
    <td class="${b >= ref[k] ? 'over' : ''}">${b.toFixed(1)}%</td><td class="refc">${ref[k].toFixed(1)}%</td></tr>`; };
  $('#rtable').innerHTML = `<tr><th></th><th>now</th><th>at ${clock(bed)}</th><th>sleep ref.</th></tr>` + row('ado') + row('a1') + row('a2a');
    $('#a1note').textContent = 'Combined = average of A1 and A2A block. Sleep reference: the block 4 h after 100 mg of caffeine in an average person. Assumes you take nothing else.';
  drawSleep(now, bed);
  drawCharts(now);
}

// Average effects of caffeine before bed (Gardiner 2023, Sleep Med Rev 69:101764)
const SLEEP = [
  { name: 'Total sleep', avg: -45, unit: 'min' },
  { name: 'Sleep efficiency', avg: -7, unit: 'pts' },
  { name: 'Time to fall asleep', avg: 9, unit: 'min' },
  { name: 'Awake after falling asleep', avg: 12, unit: 'min' },
  { name: 'Deep sleep', avg: -11.4, unit: 'min' },
];
function paperFraction(bed) {
  // last caffeine intake in the 24 h before bed, timed from the middle of the intake
  const last = state.entries.filter(e => e.caf > 0 && e.time < bed && e.time > bed - 24 * H)
    .sort((a, b) => b.time - a.time)[0];
  if (!last) return { f: 0, last: null };
  const mins = (bed - (last.time + last.minutes * 30000)) / 60000;
  const lost = Math.max(0, 21.02 - 0.05 * Math.max(0, mins) + 0.16 * last.caf);
  return { f: lost / 45, last, mins };
}
function drawSleep(now, bed) {
  const fBlock = at('ado', bed) / result.sleepRef.ado, P = paperFraction(bed);
  const fTol = Math.max(0, at('net', bed)) / result.sleepRef.a1;   // tolerance-adjusted A1 effect vs the reference
  const show = (v, unit) => { const r = Math.round(v * 10) / 10; return ((r === 0 ? '0' : (r > 0 ? '+' : '') + r) + ' ' + unit).trim(); };
  $('#sleepFor').textContent = 'bedtime ' + clock(bed);
  $('#stable').innerHTML = '<tr><th></th><th>Block</th><th>Paper</th><th>With tolerance</th></tr>'
    + SLEEP.map(m => `<tr><th>${m.name} <span class="u">(${m.unit})</span></th><td>${show(m.avg * fBlock, '')}</td><td>${show(m.avg * P.f, '')}</td><td>${show(m.avg * fTol, '')}</td></tr>`).join('');
  const caf24 = state.entries.filter(e => e.time < bed && e.time > bed - 24 * H).reduce((s, e) => s + e.caf, 0);
  $('#sleepNote').textContent = `Change versus a night without caffeine. Your block at bedtime is ${Math.round(100 * fBlock)}% of the 100 mg reference; after tolerance, ${Math.round(100 * fTol)}%.`
    + (P.last ? ` The equation uses your last intake (${fmt(P.last.caf)} mg, ${(P.mins / 60).toFixed(1)} h before bed).` : ' No caffeine logged in the 24 h before bed.')
    + (caf24 < 100 ? ` Your ${fmt(caf24)} mg in that time is below the doses studied (100 mg or more), so all columns are extrapolations.` : '');
}

let range = 'two';
const RANGES = { day: [-12, 12], two: [-24, 24], week: [-144, 24] };
const CHARTS = [
  ...SUBSTANCES.map(s => ({ key: s.key, title: s.name + ' in body', unit: 'mg' })),
  { key: 'ado', title: 'Adenosine block, combined', unit: '%', ref: true },
  { key: 'a1', title: 'A1 receptors blocked', unit: '%', ref: true },
  { key: 'a2a', title: 'A2A receptors blocked', unit: '%', ref: true },
  { key: 'net', title: 'Net effect: A1 block − tolerance', unit: 'pts', zero: true },
  { key: 'tol', title: 'Tolerance, last 14 days', unit: '%', span: [-336, 24] },
];

function niceStep(max) {
  const raw = max / 3, p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 5, 10].map(k => k * p).find(v => v >= raw);
}

function drawCharts(now) {
  const box = $('#charts');
  if (!box.children.length) {
    box.innerHTML = CHARTS.map(c => `<div class="chart" id="c-${c.key}"><div class="head"><b><span class="dot" style="background:var(--${c.key})"></span>${c.title} (${c.unit})</b><span class="read"></span></div><svg></svg>${c.key === 'tol' ? '<p class="muted small" id="tolNote"></p>' : ''}${c.key === 'net' ? '<p class="muted small">Above 0: caffeine still acting after tolerance. Below 0: withdrawal, when tolerance outweighs the remaining block. Illustrative.</p>' : ''}</div>`).join('');
  }
  for (const c of CHARTS) {
    const el = $('#c-' + c.key), svg = el.querySelector('svg'), W = svg.clientWidth || 320, Ht = 120;
    const [a, b] = c.span || RANGES[range];
    const t0 = Math.max(now + a * H, result.start), t1 = now + b * H;
    const N = Math.min(400, Math.round(W * 1.2));
    const pts = Array.from({ length: N + 1 }, (_, i) => {
      const t = t0 + (t1 - t0) * i / N;
      return { t, mid: at(c.key, t), lo: at(c.key, t, 'lo'), hi: at(c.key, t, 'hi') };
    });
    let max = Math.max(...pts.map(p => p.hi), c.ref ? result.sleepRef[c.key] : 0);
    const minV = Math.min(0, ...pts.map(p => p.lo));
    const floor = { caf: 5, px: 2, tb: 20, tp: 0.2, a1: 2, a2a: 2, ado: 2, tol: 2, net: 2 }[c.key];
    max = Math.max(max, floor) * 1.12;
    const step = niceStep(max - minV * 1.12), top = Math.ceil(max / step) * step, bot = minV < 0 ? Math.floor(minV * 1.12 / step) * step : 0;
    const L = 30, R = 6, T = 8, B = 18;
    const x = t => L + (t - t0) / (t1 - t0) * (W - L - R), y = v => T + (1 - (v - bot) / (top - bot)) * (Ht - T - B);
    const line = (list, k) => list.map((p, i) => (i ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(p[k]).toFixed(1)).join('');
    let s = '';
    for (let v = bot; v <= top + step / 2; v += step) {
      s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${+v.toFixed(2)}</text>`;
    }
    const hours = (t1 - t0) / H, gap = hours <= 30 ? 6 : hours <= 60 ? 12 : hours <= 200 ? 48 : 96;
    const tick = new Date(t0); tick.setMinutes(0, 0, 0); tick.setHours(tick.getHours() + 1);
    while (tick.getHours() % Math.min(gap, 24) !== 0) tick.setHours(tick.getHours() + 1);
    for (let t = tick.getTime(); t <= t1; t += gap * H) {
      const px = x(t); if (px > W - 20 || px < L + 10) continue;
      s += `<text x="${px}" y="${Ht - 5}" text-anchor="middle">${gap < 48 && new Date(t).getHours() !== 0 ? clock(t) : dayName(t)}</text>`;
    }
    const past = pts.filter(p => p.t <= now), future = pts.filter(p => p.t >= now);
    s += `<path d="${line(pts, 'hi')}${line([...pts].reverse(), 'lo').replace('M', 'L')}Z" fill="var(--${c.key})" opacity=".15"/>`;
    if (past.length) s += `<path d="${line(past, 'mid')}" fill="none" stroke="var(--${c.key})" stroke-width="2"/>`;
    if (future.length) s += `<path d="${line(future, 'mid')}" fill="none" stroke="var(--${c.key})" stroke-width="2" stroke-dasharray="4 3"/>`;
    if (c.zero && bot < 0) s += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="var(--ink)" opacity=".6"/>`;
    if (c.ref) { const r = result.sleepRef[c.key], bx = x(nextBedtime(now));
      s += `<line x1="${L}" x2="${W - R}" y1="${y(r)}" y2="${y(r)}" stroke="var(--muted)" stroke-dasharray="7 4"/><text x="${W - R}" y="${y(r) - 3}" text-anchor="end">sleep reference</text>`;
      if (bx > L && bx < W - R) s += `<line x1="${bx}" x2="${bx}" y1="${T}" y2="${Ht - B}" stroke="var(--muted)" stroke-dasharray="2 3"/><text x="${bx + 3}" y="${T + 8}">bed</text>`; }
    s += `<line x1="${x(now)}" x2="${x(now)}" y1="${T}" y2="${Ht - B}" stroke="var(--ink)" opacity=".5"/><line class="cross" y1="${T}" y2="${Ht - B}" stroke="var(--ink)" visibility="hidden"/>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${Ht}`);
    svg.innerHTML = s;
    const read = el.querySelector('.read');
    read.textContent = 'now ' + fmt(at(c.key, now));
    svg.onpointerdown = svg.onpointermove = e => {
      const r = svg.getBoundingClientRect();
      const px = Math.min(W - R, Math.max(L, (e.clientX - r.left) * W / r.width));
      const t = t0 + (px - L) / (W - L - R) * (t1 - t0);
      const cross = svg.querySelector('.cross');
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      read.textContent = `${dayName(t)} ${clock(t)} · ${fmt(at(c.key, t))} (${fmt(at(c.key, t, 'lo'))}–${fmt(at(c.key, t, 'hi'))})`;
    };
  }
  const week = state.entries.filter(e => e.time > now - 168 * H && e.time <= now);
  const first = Math.min(...week.map(e => e.time), now);
  const days = Math.max(1, Math.min(7, Math.ceil((now - first) / (24 * H))));
  const perDay = week.reduce((s, e) => s + e.caf, 0) / days;
  $('#tolNote').textContent = 'Illustrative only.' + (perDay < 100
    ? ` Your recent average is about ${perDay.toFixed(0)} mg of caffeine a day. Below 100 mg this curve is an extrapolation.` : '');
}

function drawLog() {
  const list = [...state.entries].sort((a, b) => b.time - a.time);
  $('#log').innerHTML = list.slice(0, 60).map(e => {
    const it = ITEMS[e.type];
    return `<li data-id="${e.id}" tabindex="0"><div><b>${it.name}</b> · ${e.qty} ${it.one}${e.qty === 1 ? '' : 's'}
      <div class="muted">${dayName(e.time)} ${clock(e.time)}, over ${e.minutes} min</div></div>
      <div class="muted">${fmt(e.caf)} mg caf${e.tb ? `<br>${fmt(e.tb)} mg theo` : ''}</div></li>`;
  }).join('') || '<li><span class="muted">Nothing yet. Tap a button above to add your first intake.</span></li>';
}

/* ---------- entry dialog ---------- */
let editing = null;
const localInput = ms => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
const round1 = v => Math.round(v * 10) / 10;
function fillMg() {
  const [c, t] = ITEMS[editing.type].per(settings()), q = +$('#fQty').value || 0;
  $('#fCaf').value = round1(c * q); $('#fTb').value = round1(t * q);
}
function openEntry(type, entry) {
  const it = ITEMS[type], last = state.last[type] || {};
  editing = entry ? { ...entry } : { type };
  $('#entryTitle').textContent = (entry ? 'Edit ' : 'Add ') + it.name.toLowerCase();
  $('#qtyLabel').textContent = it.unit;
  $('#fTime').value = localInput(entry ? entry.time : Date.now());
  $('#fMin').value = entry ? entry.minutes : last.minutes ?? it.minutes;
  $('#fQty').value = entry ? entry.qty : last.qty ?? it.qty;
  if (entry) { $('#fCaf').value = entry.caf; $('#fTb').value = entry.tb; } else fillMg();
  $('#del').style.visibility = entry ? 'visible' : 'hidden';
  $('#entry').showModal();
}
$('#fQty').addEventListener('input', fillMg);
$('#cancel').onclick = () => $('#entry').close();
$('#del').onclick = () => {
  if (!confirm('Delete this entry?')) return;
  state.entries = state.entries.filter(e => e.id !== editing.id);
  store(); $('#entry').close(); drawLog(); recompute();
};
$('#entry form').onsubmit = () => {
  const e = { id: editing.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type: editing.type,
    time: new Date($('#fTime').value).getTime(), minutes: +$('#fMin').value, qty: +$('#fQty').value,
    caf: +$('#fCaf').value, tb: +$('#fTb').value };
  state.entries = state.entries.filter(x => x.id !== e.id).concat(e);
  state.last[e.type] = { minutes: e.minutes, qty: e.qty };
  store(); drawLog(); recompute();
};
$('#log').onclick = ev => {
  const li = ev.target.closest('li[data-id]'); if (!li) return;
  const e = state.entries.find(x => x.id === li.dataset.id);
  openEntry(e.type, e);
};
$('#log').onkeydown = ev => { if (ev.key === 'Enter') $('#log').onclick(ev); };

function drawQuick() {
  $('#quick').innerHTML = Object.entries(ITEMS).map(([k, it]) => {
    const [c] = it.per(settings());
    return `<button data-type="${k}">${it.name}<small>${round1(c)} mg caf / ${it.one}</small></button>`;
  }).join('');
}
$('#quick').onclick = e => { const b = e.target.closest('button'); if (b) openEntry(b.dataset.type); };

/* ---------- settings and backup ---------- */
function openSettings() {
  const s = settings();
  $('#sWeight').value = s.weight; $('#sSpeed').value = s.speed; $('#sBed').value = s.bed; $('#sSpoon').value = s.spoon;
  $('#settings').showModal();
}
$('#openSettings').onclick = openSettings;
$('#sCancel').onclick = () => $('#settings').close();
$('#settings form').onsubmit = () => {
  state.settings = { weight: +$('#sWeight').value, speed: $('#sSpeed').value, bed: $('#sBed').value, spoon: +$('#sSpoon').value };
  store(); drawQuick(); recompute();
};
$('#export').onclick = async () => {
  const name = 'xanthine-log-backup.json';
  const text = JSON.stringify({ entries: state.entries, settings: state.settings }, null, 1);
  // iPhone: hand the file to the share sheet (Save to Files, AirDrop, mail). Elsewhere: a normal download.
  const file = typeof File === 'function' ? new File([text], name, { type: 'application/json' }) : null;
  if (IOS && file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
const num = (v, max) => typeof v === 'number' && v >= 0 && v <= max;
const validEntry = e => e && typeof e.id === 'string' && /^[\w-]{1,40}$/.test(e.id) && has(ITEMS, e.type)
  && num(e.time, 1e14) && num(e.minutes, 720) && num(e.qty, 50) && num(e.caf, 2000) && num(e.tb, 5000);
const validSettings = s => s && num(s.weight, 250) && s.weight >= 30 && ['all', 'slow', 'vslow'].includes(s.speed)
  && /^\d\d:\d\d$/.test(s.bed) && num(s.spoon, 20) && s.spoon > 0;
$('#import').onchange = async ev => {
  const file = ev.target.files[0]; ev.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const good = data.entries.filter(validEntry);
    const byId = new Map(state.entries.map(e => [e.id, e]));
    good.forEach(e => byId.set(e.id, e));
    state.entries = [...byId.values()];
    if (validSettings(data.settings)) state.settings = data.settings;
    store(); $('#settings').close(); drawQuick(); drawLog(); recompute();
    alert(`Loaded ${good.length} entries.`);
  } catch (e) { alert('That file is not a backup from this app.'); }
};

/* ---------- start ---------- */
document.querySelector('.seg').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  range = b.dataset.range;
  document.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
  if (result) drawCharts(Date.now());
};
function tick() {
  if (Date.now() - computedAt > 20 * 60000) recompute();
  draw();
}
drawQuick(); drawLog(); recompute(); draw();
setInterval(tick, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
addEventListener('resize', draw);
if (!state.settings) openSettings();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
