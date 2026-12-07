import { deckAudio } from './deck-audio.js';
import { fetchSeoulWeather, seoulScene } from './seoul-weather.js';
import { Office, sailorTitle, CREW_ACTIVITY, activityLabel, WORLD_W, WORLD_H } from './office.js';
import { ZONES, FURNITURE, TILE } from './office-map.js';
// The review tag floats over the helm wheel.
const [, wheelX, wheelY, wheelW] = FURNITURE.find(([type]) => type === 'helmWheel');
import { setupLibrary } from './library.js';
import { setupWorkshop } from './workshop.js';
import { setupCalendar } from './calendar.js';

const $ = (sel) => document.querySelector(sel);
const SPRITES = 'assets/sprites/';

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { console.warn(`could not load ${src}`); resolve(null); };
    img.src = src;
  });
}

async function loadSprites() {
  const manifest = await (await fetch(SPRITES + 'manifest.json')).json();
  const props = Object.entries(manifest.props);
  const textures = Object.entries(manifest.textures || {});
  const [fx, chars, propImgs, texImgs] = await Promise.all([
    loadImage(SPRITES + manifest.fx.file),
    Promise.all(manifest.character.list.map((c) => loadImage(SPRITES + c.file))),
    Promise.all(props.map(([, p]) => loadImage(SPRITES + p.file))),
    Promise.all(textures.map(([, t]) => loadImage(SPRITES + t.file))),
    document.fonts?.load('700 12px "Pretendard Variable"').catch(() => {}),
  ]);
  return {
    manifest, fx, chars,
    props: Object.fromEntries(props.map(([name], i) => [name, propImgs[i]])),
    textures: Object.fromEntries(textures.map(([name], i) => [name, texImgs[i]])),
  };
}

const sprites = await loadSprites();
const canvas = $('#office');
const stage = $('#stage');
const minimap = $('#minimap');
const office = new Office(canvas, sprites);
const sound = deckAudio($('#sound-toggle'),$('#sound-volume'),seoulScene(null).night);
let agents = [];
let clockSkew = 0;
let github;
const reviewBox = $('#review-box');
const taskBook = $('#task-book');
const library = setupLibrary($('#library'), sound);
const workshop = setupWorkshop($('#workshop'), sound);
const calendar = setupCalendar($('#calendar'), sound);

function fitCanvas() {
  const r = stage.getBoundingClientRect();
  office.resize(r.width, r.height, window.devicePixelRatio || 1);
  office.render();
  office.renderMinimap(minimap);
  $('#zoom-level').textContent = `${Math.round(office.cam.zoom * 100)}%`;
}
new ResizeObserver(fitCanvas).observe(stage);
fitCanvas();

// Render loop
let last = performance.now();
let tick = 0;
function frame(now) {
  office.step(Math.min(0.05, (now - last) / 1000));
  last = now;
  if (!reviewBox.hidden) {
    const helm = office.toScreen((wheelX + wheelW / 2) * TILE, (wheelY - 1) * TILE);
    reviewBox.style.left = helm.x + 'px';
    reviewBox.style.top = helm.y + 'px';
  }
  office.render();
  updateInteraction(now);
  sound.scene(office.scene.night,knot.open);
  if (!document.querySelector('dialog[open]')) sound.crewSounds(now,office);
  if (tick++ % 3 === 0) office.renderMinimap(minimap);
  $('#zoom-level').textContent = `${Math.round(office.cam.zoom * 100)}%`;
  requestAnimationFrame(frame);
}

// Live state from the server. The local server streams server-sent events; the
// shared office on Cloudflare uses a WebSocket that needs the team key first.
const native = location.protocol === 'ship:';
const mode = native ? 'native' : await fetch('api/mode').then((r) => (r.ok ? r.json() : {})).then((m) => m.mode || 'local', () => 'local');
const cloud = mode === 'cloud';
office.showOwner = cloud;
document.body.classList.toggle('cloud', cloud);

let weather = null;
function updateSky() {
  office.scene = seoulScene(weather);
  $('#seoul-weather').textContent = office.scene.label;
}
updateSky();
setInterval(updateSky, 15000);
if (!native) {
  const refresh = async () => {
    try { weather = await fetchSeoulWeather(); } catch { /* Keep the last timestamped reading. */ }
    updateSky();
  };
  refresh();
  setInterval(refresh, 15 * 60000);
}

function online(on, label) {
  $('#conn').classList.toggle('off', !on);
  $('#conn-label').textContent = label;
}

function apply(state) {
  agents = state.agents;
  clockSkew = Date.now() - state.now;
  office.update(agents);
  renderRoster();
  renderDetail();
  $('#empty').hidden = native || agents.length > 0;
}

function connectLocal() {
  const es = new EventSource('api/events');
  es.onopen = () => online(true, 'Live');
  es.onerror = () => online(false, 'Reconnecting…');
  es.onmessage = (e) => apply(JSON.parse(e.data));
}

const KEY_ITEM = 'agent-town-key';
const storedKey = () => { try { return localStorage.getItem(KEY_ITEM) || ''; } catch { return ''; } };
const storeKey = (k) => { try { k ? localStorage.setItem(KEY_ITEM, k) : localStorage.removeItem(KEY_ITEM); } catch {} };

function askKey(wrong) {
  return new Promise((resolve) => {
    const d = $('#key-dialog');
    $('#key-note').textContent = wrong ? 'That key did not work. Check it with your team.' : '';
    $('#team-key').value = '';
    d.onclose = () => resolve($('#team-key').value.trim());
    d.showModal();
  });
}

async function connectCloud(wrong = false) {
  let key = wrong ? '' : storedKey();
  if (!key) {
    online(false, 'Team key needed');
    key = await askKey(wrong);
    if (!key) return connectCloud();
  }
  const ws = new WebSocket(new URL('api/live', location.href.replace(/^http/, 'ws')));
  let ping;
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'auth', key }));
    ping = setInterval(() => ws.send('ping'), 30_000);
  };
  ws.onmessage = (e) => {
    if (e.data === 'pong') return;
    storeKey(key);
    online(true, 'Live');
    apply(JSON.parse(e.data));
  };
  ws.onclose = (e) => {
    clearInterval(ping);
    if (e.code === 4001) { storeKey(''); return connectCloud(true); }
    online(false, 'Reconnecting…');
    setTimeout(() => connectCloud(), 2000);
  };
}

if (native) {
  $('#open-settings').hidden = true;
  taskBook.hidden = false;
  taskBook.onclick = () => { sound.effect('page'); $('#tasks').showModal(); };
  $('#quick-calendar').hidden = !calendar.available;
  $('#quick-workshop').hidden = !workshop.available;
  $('#board-form').onsubmit = event => {
    event.preventDefault();
    window.webkit.messageHandlers.configureLogbook.postMessage($('#board-url').value.trim());
  };
  $('#task-refresh').onclick = () => window.webkit.messageHandlers.refreshLogbook.postMessage(true);
  reviewBox.hidden = false;
  reviewBox.onclick = () => { sound.effect('page'); $('#reviews').showModal(); };
  window.agentShipApply = state => {
    github = state.github;
    renderInbox();
    renderLogbook(state.logbook);
    weather = state.weather;
    updateSky();
    apply(state);
    online(true, '로그 연결됨');
  };
  window.webkit.messageHandlers.shipReady.postMessage(true);
} else if (cloud) {
  $('#open-settings').hidden = true;
  $('#empty h2').textContent = 'Nobody is sharing right now';
  $('#empty p').innerHTML = 'Run <code>npm run client</code> on your computer, set your name, this office\'s URL and the team key, and your agents walk in.';
  connectCloud();
} else {
  connectLocal();
}
setInterval(() => { renderRoster(); renderDetail(); }, 1000);

// ---- Moving around the office ------------------------------------------------

function local(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

let drag = null;
const pointers = new Map(); // for pinch zoom on touch screens
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, local(e));
  drag = { ...local(e), moved: false };
});
canvas.addEventListener('pointermove', (e) => {
  const p = local(e);
  if (pointers.size === 2 && pointers.has(e.pointerId)) {
    const [a, b] = [...pointers.values()];
    const before = Math.hypot(a.x - b.x, a.y - b.y);
    pointers.set(e.pointerId, p);
    const [c, d] = [...pointers.values()];
    const after = Math.hypot(c.x - d.x, c.y - d.y);
    if (before > 0) office.zoomAt(after / before, (c.x + d.x) / 2, (c.y + d.y) / 2);
    if (drag) drag.moved = true;
    return;
  }
  if (drag && (drag.moved || Math.hypot(p.x - drag.x, p.y - drag.y) > 4)) {
    office.panBy(drag.x - p.x, drag.y - p.y);
    drag = { ...p, moved: true };
    canvas.classList.add('dragging');
    $('#tooltip').hidden = true;
    return;
  }
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
  hover(e, p);
});
const endPointer = (e) => {
  pointers.delete(e.pointerId);
  if (drag && !drag.moved && e.type === 'pointerup') {
    const w = office.toWorld(...Object.values(local(e)));
    const c = office.hit(w.x, w.y);
    select(c?.id || null);
    // A click on the deck sends the captain there; on furniture he uses it.
    if (!c) { stopSteering(); office.captainTo(w.x, w.y); }
  }
  if (!pointers.size) drag = null;
  canvas.classList.remove('dragging');
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { office.hover = null; $('#tooltip').hidden = true; });

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const p = local(e);
  const scale = e.deltaMode === 1 ? 16 : 1; // lines -> pixels
  if (e.ctrlKey || e.metaKey) office.zoomAt(Math.exp(-e.deltaY * scale * 0.01), p.x, p.y);
  else office.panBy(e.deltaX * scale, e.deltaY * scale);
}, { passive: false });

const captainKeys = new Map(Object.entries({
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
}));
const heldKeys = new Set();
function stopSteering() {
  heldKeys.clear();
  office.captainDirection = null;
}
window.addEventListener('blur', stopSteering);
document.addEventListener('visibilitychange', stopSteering);
document.addEventListener('focusin', e => {
  if (e.target.closest('dialog, input, textarea, [contenteditable="true"]')) stopSteering();
});
window.addEventListener('keyup', e => {
  heldKeys.delete(e.code);
  office.captainDirection = captainKeys.get([...heldKeys].at(-1));
});
const nearButton = $('#near-action');
const knot = $('#knot');
let knotStart = 0, knots = 0, attempts = 0;
function knotPosition(now) {
  return 50 - 50 * Math.cos((now-knotStart) / (320 - knots*35));
}
function updateInteraction(now) {
  const target = office.nearbyAction(native);
  nearButton.hidden = !target;
  const text = target ? 'Space · ' + target.label : '';
  if (nearButton.textContent !== text) nearButton.textContent = text;
  if (knot.open && knots < 3) $('#rope-track i').style.left = knotPosition(now) + '%';
}
function startKnots() {
  knots = attempts = 0;
  knotStart = performance.now();
  $('#rope-track i').style.left = '0%';
  $('#knot-score').textContent = '매듭 0 / 3';
  $('#tie-knot').textContent = '매듭 조이기';
}
$('#tie-knot').onclick = () => {
  if (knots === 3) return startKnots();
  const pos = parseFloat($('#rope-track i').style.left);
  const hit = pos >= 40 && pos <= 60;
  attempts++;
  if (hit) knots++;
  sound.effect(knots === 3 ? 'secured' : hit ? 'tie' : 'slip');
  $('#knot-score').textContent = knots === 3 ? `밧줄 고정 완료! ${attempts}번 만에 매듭 세 개를 묶었습니다.` :
    `${hit ? '단단히 묶었습니다.' : '밧줄이 미끄러졌습니다.'} 매듭 ${knots} / 3`;
  if (knots === 3) $('#tie-knot').textContent = '한 번 더';
  knotStart = performance.now();
  $('#rope-track i').style.left = '0%';
};
function interact() {
  const target = office.nearbyAction(native);
  if (!target) return;
  stopSteering();
  switch (target.type) {
    case 'sailor':
      select(target.id,false);
      $('#detail .now').scrollIntoView({block:'nearest'});
      break;
    case 'wake':
    case 'hammock': sound.effect('hammock'); office.toggleHammock(target); break;
    case 'bell': sound.effect('bell'); office.bellAt = office.t; break;
    case 'chart': taskBook.click(); break;
    case 'helmWheel': reviewBox.click(); break;
    case 'chartShelf':
    case 'books': library.open(); break;
    case 'workbench':
    case 'tools': workshop.open(); break;
    case 'calendar': calendar.open(); break;
    case 'coil':
      sound.effect('tie');
      startKnots();
      knot.showModal();
      $('#tie-knot').focus();
      break;
  }
}
function dismissActivity() {
  const modal = document.querySelector('dialog[open]');
  if (modal) modal.close();
  else if (office.selected) select(null);
  else if (office.captain.restSpot) office.toggleHammock();
}
if (native) window.agentShipDismiss = dismissActivity;
nearButton.onclick = interact;
$('#quick-calendar').onclick = () => calendar.open();
$('#quick-workshop').onclick = () => workshop.open();
$('#quick-library').onclick = () => library.open();
// Number keys open the same places as the buttons in the top-left corner.
const quickKeys = { Digit1: taskBook, Digit2: $('#quick-calendar'), Digit3: $('#quick-workshop'), Digit4: $('#quick-library') };
for (const [code, button] of Object.entries(quickKeys)) quickKeys['Numpad' + code.slice(5)] = button;
office.onArrive = (errand) => { if (office.nearbyAction(native)?.type === errand) interact(); };
requestAnimationFrame(frame);
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, dialog, [contenteditable="true"]')) return;
  if (e.code === 'Space' && !e.target.closest('button, a, select') && office.nearbyAction(native)) {
    e.preventDefault();
    if (!e.repeat) interact();
    return;
  }
  const quick = quickKeys[e.code];
  if (quick) {
    e.preventDefault();
    if (!e.repeat && !quick.hidden) quick.click();
    return;
  }
  if (captainKeys.has(e.code)) {
    e.preventDefault();
    if (!e.repeat) {
      canvas.focus({ preventScroll:true });
      heldKeys.add(e.code);
      office.captainDirection = captainKeys.get(e.code);
      office.steerCaptain(office.captainDirection);
    }
  }
  else if (e.key === '+' || e.key === '=') office.zoomAt(1.2);
  else if (e.key === '-') office.zoomAt(1 / 1.2);
  else if (e.key === '0') office.fit();
  else if (e.key === 'Escape' && !e.repeat) dismissActivity();
});

$('#zoom-in').onclick = () => office.zoomAt(1.25);
$('#zoom-out').onclick = () => office.zoomAt(1 / 1.25);
$('#zoom-fit').onclick = () => office.fit();

// Click or drag on the minimap to jump there.
function jump(e) {
  const r = minimap.getBoundingClientRect();
  office.following = null;
  office.centerOn(((e.clientX - r.left) / r.width) * WORLD_W, ((e.clientY - r.top) / r.height) * WORLD_H, e.type === 'pointerdown');
}
minimap.addEventListener('pointerdown', (e) => { minimap.setPointerCapture(e.pointerId); jump(e); });
minimap.addEventListener('pointermove', (e) => { if (e.buttons) jump(e); });

function hover(e, p) {
  const w = office.toWorld(p.x, p.y);
  const c = office.hit(w.x, w.y);
  office.hover = c?.id || null;
  canvas.classList.toggle('hovering', !!c);
  const tip = $('#tooltip');
  if (!c) { tip.hidden = true; return; }
  const a = c.agent;
  tip.innerHTML = `<b>${esc(sailorTitle(a))}${a.project ? ' · ' + esc(a.project) : ''}</b><span class="act ${esc(a.activity)}">${esc(activityLabel(a.activity))}</span>${esc(a.detail)}`;
  tip.style.left = `${Math.min(p.x + 16, stage.clientWidth - 300)}px`;
  tip.style.top = `${p.y + 16}px`;
  tip.hidden = false;
}

function select(id, follow = true) {
  if (id && office.chars.get(id)?.agent.activity === 'waiting') sound.effect('call');
  office.selected = id;
  if (id && follow) office.follow(id);
  else if (!id) office.following = null;
  renderRoster();
  renderDetail();
}

// ---- Side panel ---------------------------------------------------------------

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function ago(t) {
  const s = Math.max(0, Math.round((Date.now() - clockSkew - t) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

function sourceBadge(a) {
  return `<span class="badge ${a.source === 'codex' ? 'codex' : ''}">${a.source === 'codex' ? 'Codex' : 'Claude Code'}</span>`;
}

function avatar(a, cls = '') {
  const sailor = office.chars.get(a.id);
  if (!sailor) return '';
  const { frame, rows, list } = sprites.manifest.character;
  const file = encodeURI(SPRITES + list[sailor.sprite].file);
  const row = rows.indexOf('idle_down');
  const costume = sailor.costume.map(([x,y,w,h,color]) =>
    `<rect x="${x*4}" y="${row*frame+y*4}" width="${w*4}" height="${h*4}" fill="${color}"/>`).join('');
  return `<span class="avatar ${cls}" aria-hidden="true">
    <svg viewBox="20 ${row * frame + 2} 88 88"><image href="${esc(file)}" width="${frame * 4}" height="${frame * rows.length}"/>${costume}</svg>
  </span>`;
}

let rosterMarkup;
function renderRoster() {
  // Busy agents first, then the ones waiting on you, then idle; newest first within each.
  const rank = (a) => (a.activity === 'idle' ? 2 : a.activity === 'waiting' ? 1 : 0);
  const mains = agents.filter((a) => a.kind !== 'subagent').sort((a, b) => rank(a) - rank(b) || b.lastEventAt - a.lastEventAt);
  $('#count').textContent = mains.length ? mains.length : '';
  // In a shared office, each person's agents sit under that person's name.
  const people = new Map();
  for (const a of mains) {
    if (!people.has(a.userId)) people.set(a.userId, { name: a.userName, agents: [] });
    people.get(a.userId).agents.push(a);
  }
  const grouped = cloud || people.size > 1;
  const items = [];
  for (const p of [...people.values()].sort((x, y) => x.name.localeCompare(y.name))) {
    if (grouped) items.push(`<li class="person"><span>${esc(p.name)}</span><span class="n">${p.agents.length}</span></li>`);
    const addCrew = (a, depth) => {
      items.push(rosterItem(a, depth));
      for (const child of agents.filter(x => x.parentId === a.id)) addCrew(child, depth + 1);
    };
    for (const a of p.agents) addCrew(a, 0);
  }
  const next = items.join('') || '<li class="empty">승선한 선원이 없습니다.</li>';
  if (next === rosterMarkup) return;
  rosterMarkup = next;
  const focused = document.activeElement?.dataset.id;
  $('#roster').innerHTML = next;
  if (focused) $('#roster').querySelector(`button[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

$('#roster').addEventListener('click', event => {
  const sailor = event.target.closest('button[data-id]');
  if (sailor) select(sailor.dataset.id);
});

function rosterItem(a, sub) {
  const [name, action] = CREW_ACTIVITY[a.activity] || [a.activity, ''];
  return `<li class="${sub ? 'sub' : ''} ${office.selected === a.id ? 'sel' : ''}"><button type="button" title="${esc(sailorTitle(a))}" data-id="${esc(a.id)}" aria-label="${esc(sailorTitle(a))} · ${esc(a.project || '세션')} · ${esc(a.sessionId.slice(-8))} · ${esc(activityLabel(a.activity))}">
    ${avatar(a)}
    <span class="who"><span class="name">${'↳ '.repeat(sub)}${esc(sailorTitle(a))}</span>
      <span class="title">${esc(office.chars.get(a.id).role.name)} · ${esc(a.sessionId.slice(-8))} · ${esc(a.project || a.detail)}</span></span>
    <span class="act ${esc(a.activity)}">${esc(name)}<small>${esc(action)}${a.activity === 'waiting' || a.activity === 'idle' ? ` · ${ago(a.since)}` : ''}</small></span></button></li>`;
}

function prLink(p, prefix) {
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(p.url)) return '';
  return `<a href="${esc(p.url)}">${esc(prefix)} #${Number(p.number)} · ${esc(p.title)} ↗</a>`;
}

function setMarkup(el, markup) {
  if (el._markup !== markup) { el.innerHTML = markup; el._markup = markup; }
}

const taskStatuses = ['진행 중', '할 일', '보류'];
const voyageStatuses = new Map([['진행 중', '항해 중'], ['할 일', '출항 준비'], ['보류', '닻 내림'], ['완료', '입항 완료']]);
let taskStatus = taskStatuses[0];
let savedBook;
const foldedParents = new Set();
$('#task-list').addEventListener('toggle', event => {
  const group = event.target;
  if (!group.matches('details[data-parent]') || !group.isConnected) return;
  if (group.open) foldedParents.delete(group.dataset.parent);
  else foldedParents.add(group.dataset.parent);
}, true);
$('#task-index').onclick = event => {
  const button = event.target.closest('button[data-status]');
  if (!button || button.dataset.status === taskStatus) return;
  taskStatus = button.dataset.status;
  renderLogbook(savedBook);
  $('#task-index button[aria-pressed="true"]').focus();
  $('#task-list').scrollTop = 0;
};

function renderLogbook(book) {
  if (book && (!savedBook || savedBook.view !== book.view)) {
    $('#board-url').value = book.view || '';
    $('#board-settings').open = !book.view;
  }
  savedBook = book;
  const { items = [], loading, updated, error } = book || { loading: true };
  $('#task-count').textContent = updated ? String(items.length) : '';
  const sync = updated ? new Date(updated).toLocaleString('ko-KR', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '';
  $('#task-refresh').disabled = !!loading || !book?.view;
  $('#board-form button').disabled = !!loading;
  $('#task-summary').textContent = [
    updated && `미완료 ${items.length}건 · 마지막 갱신 ${sync}`,
    loading ? '갱신 중…' : ({
      'invalid-view': '보기 링크에 v=가 포함되어 있는지 확인하세요.',
      schema: '이 보기에 제목·담당자·상태 속성이 필요합니다.',
      quota: 'Notion 조회 한도에 도달했습니다.',
      network: 'Notion에 연결하지 못했습니다.',
      'cache-read': '저장된 목록을 읽지 못했습니다.',
      'cache-write': '현재 목록을 Mac에 저장하지 못했습니다.'
    })[error],
    !loading && (!book?.view ? '먼저 사용할 Notion 보드를 설정하세요.' : !updated && '새로고침을 누르면 Notion에서 가져옵니다.')
  ].filter(Boolean).join(' · ');
  const statuses = [...new Set([...taskStatuses, ...items.map(t => t.status).filter(s => s && s !== '완료')])];
  setMarkup($('#task-index'), statuses.map(status => {
    const count = items.filter(t => t.status === status).length;
    return `<button type="button" data-status="${esc(status)}" aria-pressed="${taskStatus === status}"><span>${esc(voyageStatuses.get(status) || status)}${voyageStatuses.has(status) ? `<small>${esc(status)}</small>` : ''}</span><b>${updated ? count : '–'}</b></button>`;
  }).join('') + '<p>입항 완료(완료) 업무는 내 할 일 집계에서 제외합니다.</p>');
  $('#task-section').textContent = voyageStatuses.get(taskStatus) || taskStatus;
  const tasks = items.filter(t => t.status === taskStatus);
  function taskLink(task, nested = false) {
    if (!/^https:\/\/app\.notion\.com\/p\/[a-f0-9]{32}$/i.test(task.url)) return '';
    const priority = task.priority ? `<span class="priority" data-priority="${esc(task.priority)}">${esc(task.priority)}</span>` : '';
    const due = task.due ? `<span>마감 ${esc(task.due.slice(0,10))}</span>` : '';
    return `<a href="${esc(task.url)}"><b>${esc(task.title)}</b><small>${nested ? esc(voyageStatuses.has(task.status) ? `${voyageStatuses.get(task.status)} · ${task.status}` : task.status) : ''}${priority}${due}</small></a>`;
  }
  function taskTree(task, nested = false) {
    const link = taskLink(task, nested);
    if (!task.children?.length) return link;
    const children = task.children.map(child => taskTree(child, true)).join('');
    return `${link}<details data-parent="tree-${esc(task.url)}" open><summary>하위 이슈 <small>${task.children.length}건</small></summary><div>${children}</div></details>`;
  }
  const nestedUrls = new Set();
  function collectChildren(task) {
    for (const child of task.children || []) {
      nestedUrls.add(child.url);
      collectChildren(child);
    }
  }
  for (const task of tasks) collectChildren(task);
  const groups = new Map();
  for (const task of tasks) {
    if (nestedUrls.has(task.url)) continue;
    if (!task.parents?.length) {
      groups.set(task.url + ':single', { tasks: [task] });
      continue;
    }
    for (const parent of task.parents) {
      if (!groups.has(parent.url)) groups.set(parent.url, { parent, tasks: [] });
      groups.get(parent.url).tasks.push(task);
    }
  }
  const html = [...groups.values()].map(group => {
    const links = group.tasks.map(task => taskTree(task)).join('');
    if (!group.parent) return links;
    return `<details data-parent="${esc(group.parent.url)}" open><summary>${esc(group.parent.title)} <small>${group.tasks.length}건</small></summary><div>${links}</div></details>`;
  }).join('') || (updated ? `<p>‘${esc(voyageStatuses.get(taskStatus) || taskStatus)}’ 상태인 업무가 없습니다.</p>` : '');
  const list = $('#task-list');
  if (list._markup !== html) {
    setMarkup(list, html);
    for (const group of list.querySelectorAll('details')) group.open = !foldedParents.has(group.dataset.parent);
  }

}

function renderInbox() {
  const inbox = github?.inbox;
  const failure = 'GitHub 조회 실패 · gh auth status에서 로그인 상태를 확인하세요.';
  const content = !inbox ? 'GitHub 조회 중…' : inbox.error ? failure :
    inbox.items.map(p => prLink(p, p.repository)).join('') || '지금 요청받은 리뷰가 없습니다.';
  setMarkup($('#review-list'), content);
  reviewBox.textContent = inbox?.items ? '✉ 리뷰함 ' + inbox.items.length : '✉ 리뷰함';
}

function renderPull(a) {
  const panel = $('#pull-detail');
  panel.hidden = !native || !a;
  if (panel.hidden) return;
  let owner = a;
  while (owner?.parentId) owner = agents.find(other => other.id === owner.parentId);
  const link = owner && github?.links[owner.id];
  const content = !link ? 'GitHub 조회 중…' : link.error ? 'GitHub 조회 실패 · gh 로그인 상태를 확인하세요.' :
    link.missing ? '세션의 GitHub 저장소 또는 브랜치 정보가 없습니다.' :
    link.branch !== owner.branch || link.cwd !== owner.cwd ? '브랜치 정보 갱신 중…' :
    link.items.map(p => prLink(p, p.status)).join('') || '이 브랜치에 연결된 PR이 없습니다.';
  setMarkup(panel, `<h3>${a.parentId ? '상위 선원의 PR' : '연결된 GitHub PR'}</h3>${content}`);
}

function renderDetail() {
  const el = $('#detail');
  const a = agents.find((x) => x.id === office.selected);
  renderPull(a);
  if (!a) { el.hidden = true; return; }
  el.hidden = false;
  const parent = a.parentId && agents.find((x) => x.id === a.parentId);
  const subs = agents.filter((x) => x.parentId === a.id);
  const scroll = el.dataset.session === a.id ? el.querySelector('ol')?.scrollTop : 0;
  el.dataset.session = a.id;
  el.innerHTML = `
    <div class="top">${avatar(a, 'big')}<div class="id"><h2>${esc(sailorTitle(a))}</h2><div>${sourceBadge(a)} <span class="muted small">${esc(office.chars.get(a.id).role.name)}</span> ${a.kind === 'subagent' ? `<span class="muted small">보조 선원${a.name && a.name !== sailorTitle(a) ? ' · ' + esc(a.name) : ''}</span>` : ''}</div></div>
      <button class="close" title="닫기 (Esc)">×</button></div>
    ${a.title && a.title !== sailorTitle(a) ? `<div class="task">${esc(a.title)}</div>` : ''}
    <div class="now"><div class="label">현재 활동 · ${ago(a.since)}</div>
      <div class="what act ${esc(a.activity)}">${esc(activityLabel(a.activity))}</div>
      <div class="why">${esc(a.activity === 'waiting' ? ({
        'Done. Waiting for you':'작업을 마쳤고 다음 지시를 기다립니다.',
        'Interrupted by you':'작업이 중단되어 다음 지시를 기다립니다.',
        'Waiting for you to approve the plan':'계획 승인을 기다립니다.',
        'Asking you a question':'질문에 대한 응답을 기다립니다.',
      }[a.detail] || a.detail) : a.detail)}</div>
      ${a.activity === 'waiting' && a.waitNote ? `<p class="call-note">${esc(a.waitNote)}</p>` : ''}</div>
    <dl>
      ${cloud ? `<dt>Person</dt><dd>${esc(a.userName)}</dd>` : ''}
      ${a.project ? `<dt>프로젝트</dt><dd>${esc(a.project)}</dd>` : ''}
      ${a.branch ? `<dt>브랜치</dt><dd>${esc(a.branch)}</dd>` : ''}
      ${a.model ? `<dt>모델</dt><dd>${esc(a.model)}</dd>` : ''}
      ${parent ? `<dt>상위 선원</dt><dd>${esc(sailorTitle(parent))} · ${esc(parent.project)}</dd>` : ''}
      ${subs.length ? `<dt>위임받은 선원</dt><dd>${subs.map((s) => esc(s.name)).join(', ')}</dd>` : ''}
      ${a.cwd ? `<dt>폴더</dt><dd>${esc(a.cwd)}</dd>` : ''}
      <dt>세션</dt><dd>${esc(a.sessionId)}</dd>
      <dt>마지막 활동</dt><dd>${ago(a.lastEventAt)} 전</dd>
    </dl>
    <h3>최근 활동</h3>
    <ol>${a.history.map((h) => `<li><span class="t">${ago(h.t)}</span><span>${esc(h.detail)}</span></li>`).join('')}</ol>`;
  if (scroll) el.querySelector('ol').scrollTop = scroll;
  el.querySelector('.close').onclick = () => select(null);
}

$('#legend').innerHTML = ZONES.filter((z) => z.activities.length)
  .map((z) => `<li><b>${esc(z.label)}</b><span>${z.activities.map((x) => esc(activityLabel(x))).join(', ')}</span></li>`).join('');

// ---- Settings: which agents to watch -------------------------------------------

const dialog = $('#settings');
$('#open-settings').onclick = async () => {
  const { config, types, demo, file } = await (await fetch('api/config')).json();
  $('#agent-list').innerHTML = config.agents.map((a, i) => `
    <div class="agent-row" data-i="${i}" data-type="${esc(a.type)}">
      <input type="checkbox" ${a.enabled ? 'checked' : ''} id="ag-${i}">
      <label for="ag-${i}"><b>${esc(types[a.type] || a.type)}</b></label>
      <input class="path" type="text" value="${esc(a.path)}" spellcheck="false">
    </div>`).join('');
  $('#user-name').value = config.user.name;
  $('#settings-note').textContent = demo ? 'Demo mode is on: the office shows simulated agents, but your changes are still saved.' : `Saved to ${file}`;
  dialog.showModal();
};
$('#save-settings').onclick = async (e) => {
  e.preventDefault();
  const rows = [...document.querySelectorAll('.agent-row')];
  const body = {
    agents: rows.map((r) => ({ type: r.dataset.type, enabled: r.querySelector('input[type=checkbox]').checked, path: r.querySelector('.path').value.trim() })),
    user: { name: $('#user-name').value.trim() || undefined },
  };
  const res = await fetch('api/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (res.ok) dialog.close();
  else $('#settings-note').textContent = (await res.json()).error;
};
