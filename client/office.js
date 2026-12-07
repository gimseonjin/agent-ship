import { CREW_ROLES } from './crew-roles.js';
import { drawDeckLight } from './deck-light.js';
import { drawSky } from './seoul-weather.js';
import { TILE, COLS, ROWS, ZONES, FURNITURE, FITTINGS, DOOR, SEATS, FLAT, DECKS, SPANS, WATERLINE, HOLD, buildBlocked, routeTo, deckFor } from './office-map.js';
import { hatBand, atWork, drawDeckDetails, drawHandwork } from './deck-details.js';
import { paintStatic, SEA_COLOR, SKY_COLOR } from './floor.js';

export const WORLD_W = COLS * TILE;
export const WORLD_H = ROWS * TILE;
const SPEED = 150;          // world px per second
const CAPTAIN_SPEED = 250;  // the captain crosses the ship on errands
const CHAR = 64;            // character frame in world px
const FEET = 62;            // feet baseline inside the frame
const SUB_SCALE = 0.78;     // subagents are drawn smaller
// Seconds an activity must last before its character walks off. Tuned on real
// logs: 63% fewer room changes than moving at once, and far fewer trips that end
// before the character arrives. Short thinking between tool calls is the most
// common blip, so it waits longer.
const MOVE_DELAY = 1.5;
const THINK_DELAY = 3;
const MAX_ZOOM = 2.5;
const FONT = '"Pretendard Variable", Pretendard, -apple-system, "Apple SD Gothic Neo", "Segoe UI", system-ui, sans-serif';
const ZONE_OF = Object.fromEntries(ZONES.flatMap((z) => z.activities.map((a) => [a, z])));
const WORKING = new Set(['editing', 'talking', 'reading', 'searching', 'running', 'mcp']);
const SOURCE_COLOR = { 'claude-code': '#e8875a', codex: '#2fb38c' };

export const CREW_ACTIVITY = {
  thinking: ['항로 구상', '계획 중'],
  talking: ['항해일지 집필', '답변 작성'],
  reading: ['해도 열람', '파일 읽기'],
  editing: ['선체 수리', '파일 편집'],
  searching: ['망루 정찰', '검색 중'],
  running: ['기관 가동', '명령 실행'],
  mcp: ['기류 신호', 'MCP 호출'],
  subagent: ['선원 파견', '작업 위임'],
  waiting: ['선장 호출', '응답 대기'],
  idle: ['해먹 휴식', '쉬는 중'],
};

export function activityLabel(activity) {
  return CREW_ACTIVITY[activity]?.join(' · ') || activity;
}

export function sailorTitle(agent) {
  if (agent.kind === 'subagent') return agent.title || agent.name;
  if (agent.source === 'codex') return agent.chatTitle || agent.title || `${agent.name} · ${agent.sessionId.slice(-8)}`;
  if (agent.source === 'claude-code') return agent.title || `${agent.name} · ${String(agent.sessionId || '').slice(-8)}`;
  return agent.name;
}

export function zoneFor(activity) {
  return ZONE_OF[activity] || ZONE_OF.idle;
}

function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const blocked = buildBlocked();
const actionNames = {
  hammock: '해먹에 눕기', coil: '밧줄 매듭 도전', bell: '갑판 종 울리기',
  chart: '내 할 일 펼치기', helmWheel: '리뷰함 열기', calendar: '항해 달력 펼치기',
  chartShelf: '항해 서고에서 책 읽기', books: '항해 서고에서 책 읽기',
  workbench: '목수 공방 터미널 열기', tools: '목수 공방 터미널 열기',
};
const interactiveFurniture = [...FURNITURE,...FITTINGS].filter(([type]) => actionNames[type]);

function findPath(from, to) {
  if (blocked[to[1]]?.[to[0]] !== false) return [];
  const key = (x, y) => y * COLS + x;
  const prev = new Map([[key(...from), null]]);
  const queue = [from];
  for (let qi = 0; qi < queue.length; qi++) {
    const [x, y] = queue[qi];
    if (x === to[0] && y === to[1]) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || prev.has(key(nx, ny))) continue;
      if (blocked[ny][nx]) continue;
      prev.set(key(nx, ny), [x, y]);
      queue.push([nx, ny]);
    }
  }
  if (!prev.has(key(...to))) return [];
  const path = [];
  for (let p = to; p; p = prev.get(key(...p))) path.unshift(p);
  return path.slice(1);
}

const feet = ([tx, ty]) => ({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE - 3 });
const tileOf = (x, y) => [Math.max(0, Math.min(COLS - 1, Math.floor(x / TILE))), Math.max(0, Math.min(ROWS - 1, Math.floor((y - 1) / TILE)))];

export function placeName(s, w, h, view, occupied) {
  const margin = 3;
  const offsets = [-w / 2, 24, -w - 24];
  // Try the feet first, then progressively more distant rows on either side.
  for (let row = 0; row <= Math.ceil(view.h / (h + margin)); row++) {
    for (const level of row ? [row, -row] : [0]) {
      const y = Math.round(s.y + 5 + level * (h + margin));
      if (y < margin || y + h > view.h - margin) continue;
      for (const offset of offsets) {
        const x = Math.max(margin, Math.min(view.w - w - margin, Math.round(s.x + offset)));
        const blocked = occupied.some(r => x < r.x + r.w + margin && x + w + margin > r.x &&
          y < r.y + r.h + margin && y + h + margin > r.y);
        if (!blocked) return { x, y, w, h };
      }
    }
  }
  return null;
}

export function createCaptain() {
  return {
    ...feet([22, 10]), agent: { name: '캡틴 · 나', activity: 'captain' },
    id: Symbol('captain'), dir: 'down', walking: false, path: [], alpha: 1, sprite: 0,
    costume: [
      [9,18,15,8,'#213955'], [10,18,3,2,'#f4c665'], [20,18,3,2,'#f4c665'],
      [14,18,4,3,'#fff0c8'], [13,21,1,4,'#d99b49'], [19,21,1,4,'#d99b49'],
      [10,24,13,2,'#ab443a'], [15,24,3,2,'#edc66b'],
      [6,4,20,4,'#182836'], [10,2,13,4,'#182836'], [13,1,7,2,'#182836'],
      [7,5,5,1,'#efbf65'], [11,6,10,1,'#efbf65'], [20,5,5,1,'#efbf65'],
      [16,3,2,2,'#ffe5a4'], [21,2,4,2,'#ba493a'], [23,0,4,2,'#ffdca0'],
    ],
  };
}

export class Office {
  constructor(canvas, sprites) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sprites = sprites;
    this.scale = sprites.manifest.scale;
    this.floor = paintStatic(sprites, this.scale);
    this.props = FURNITURE.filter(([type]) => !FLAT.has(type)).map(([type, x, y, w, h]) => ({ type, x, y, w, h, seat: SEATS.has(type) }));
    this.captain = createCaptain();
    this.chars = new Map();
    this.spotOwner = new Map(); // "zone:index" -> agent id
    this.selected = null;
    this.hover = null;
    this.following = null;
    this.t = 0;
    this.chartTime = 0;
    this.bellAt = -Infinity;
    this.view = { w: 1, h: 1, dpr: 1 };
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.camTarget = null;
  }

  // ---- Camera -------------------------------------------------------------

  resize(w, h, dpr) {
    const fitView = this.view.w === 1 || this.cam.zoom <= this.minZoom();
    this.view = { w, h, dpr };
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    if (fitView) this.cam.zoom = this.minZoom();
    else this.cam.zoom = Math.max(this.cam.zoom, this.minZoom());
    this.clamp();
  }

  minZoom() {
    return Math.min(this.view.w / WORLD_W, this.view.h / WORLD_H) * 0.98;
  }

  clamp() {
    const { w, h } = this.view, z = this.cam.zoom;
    const fit = (pos, view, world) => (view / z >= world ? (world - view / z) / 2 : Math.max(0, Math.min(world - view / z, pos)));
    this.cam.x = fit(this.cam.x, w, WORLD_W);
    this.cam.y = fit(this.cam.y, h, WORLD_H);
  }

  centerOn(wx, wy, smooth = true) {
    const x = wx - this.view.w / 2 / this.cam.zoom, y = wy - this.view.h / 2 / this.cam.zoom;
    if (smooth) this.camTarget = { x, y };
    else { this.cam.x = x; this.cam.y = y; this.camTarget = null; this.clamp(); }
  }

  panBy(dx, dy) {
    this.cam.x += dx / this.cam.zoom;
    this.cam.y += dy / this.cam.zoom;
    this.camTarget = null;
    this.following = null;
    this.clamp();
  }

  zoomAt(factor, sx = this.view.w / 2, sy = this.view.h / 2) {
    const before = this.toWorld(sx, sy);
    this.cam.zoom = Math.max(this.minZoom(), Math.min(MAX_ZOOM, this.cam.zoom * factor));
    this.cam.x = before.x - sx / this.cam.zoom;
    this.cam.y = before.y - sy / this.cam.zoom;
    this.camTarget = null;
    this.clamp();
  }

  fit() {
    this.cam.zoom = this.minZoom();
    this.following = null;
    this.centerOn(WORLD_W / 2, WORLD_H / 2, false);
  }

  follow(id) {
    this.following = id;
    const c = this.chars.get(id);
    if (c) this.centerOn(c.x, c.y - 24);
  }

  toWorld(sx, sy) {
    return { x: this.cam.x + sx / this.cam.zoom, y: this.cam.y + sy / this.cam.zoom };
  }

  toScreen(wx, wy) {
    return { x: (wx - this.cam.x) * this.cam.zoom, y: (wy - this.cam.y) * this.cam.zoom };
  }

  // ---- Agents -------------------------------------------------------------

  // Reconciles characters with the latest agent list from the server.
  update(agents) {
    const seen = new Set();
    for (const a of agents) {
      seen.add(a.id);
      let c = this.chars.get(a.id);
      if (!c) {
        const parent = a.parentId && this.chars.get(a.parentId);
        const start = parent ? { x: parent.x, y: parent.y } : feet(DOOR);
        c = { id: a.id, x: start.x, y: start.y, path: [], dir: 'up', spot: null, leaving: false, alpha: 0, sprite: this.pickSprite(a) };
        const seed = hash(a.id);
        c.role = CREW_ROLES[seed % CREW_ROLES.length];
        c.band = hatBand(seed, c.sprite);
        c.costume = [...c.role.pieces, ...c.band];
        this.chars.set(a.id, c);
      }
      if (c.agent && c.agent.activity !== 'waiting' && a.activity === 'waiting') this.bellAt = this.t;
      c.workZone = zoneFor(a.activity).id;
      c.agent = a;
      c.leaving = false;
      this.plan(c);
    }
    for (const c of this.chars.values()) {
      if (!seen.has(c.id) && !c.leaving) {
        c.leaving = true;
        this.release(c);
        const parent = c.agent.parentId && this.chars.get(c.agent.parentId);
        this.walk(c, parent && !parent.leaving ? tileOf(parent.x, parent.y) : DOOR);
      }
    }
  }

  // Decides where a character should go for its agent's current activity.
  // Real agents switch activity every second or two (a tool call, then a look at
  // its result), far faster than a character can cross the office. So: an agent
  // reviewing a result stays put, and other moves wait until the new activity
  // has lasted MOVE_DELAY (THINK_DELAY for thinking), so a burst of quick calls
  // does not send it running. Its bubble still shows the current activity.
  plan(c) {
    const a = c.agent;
    const zone = zoneFor(a.activity);
    if (!c.spot) { c.pending = null; this.sendTo(c, zone); return; }
    if (a.stay || c.spot.key.startsWith(`${zone.id}:`)) { c.pending = null; return; }
    const urgent = a.activity === 'waiting' || a.activity === 'idle' || a.activity === 'subagent';
    if (urgent) { c.pending = null; this.sendTo(c, zone); return; }
    if (c.pending?.zone !== zone) c.pending = { zone, at: this.t };
  }

  pickSprite(a) {
    const all = this.sprites.manifest.character.list.map((ch, i) => ({ ...ch, i }));
    const family = all.filter((ch) => ch.family === a.source);
    const pool = family.length ? family : all;
    // Prefer a look nobody in the office has yet; fall back to the hash.
    const used = new Set([...this.chars.values()].map((c) => c.sprite));
    const start = hash(a.id) % pool.length;
    for (let k = 0; k < pool.length; k++) {
      const ch = pool[(start + k) % pool.length];
      if (!used.has(ch.i)) return ch.i;
    }
    const parent = a.parentId && this.chars.get(a.parentId);
    const idx = parent && pool[start].i === parent.sprite ? (start + 1) % pool.length : start;
    return pool[idx].i;
  }

  release(c) {
    if (c.spot) this.spotOwner.delete(c.spot.key);
    c.spot = null;
  }

  sendTo(c, zone) {
    this.release(c);
    const n = zone.spots.length;
    const start = hash(c.id) % n;
    let spot = null;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n;
      const key = `${zone.id}:${i}`;
      if (!this.spotOwner.has(key)) { spot = { key, tile: zone.spots[i].slice(0, 2), face: zone.spots[i][2] }; break; }
    }
    if (!spot) {
      const [x, y, w, h] = zone.rect;
      const startTile = hash(c.id) % (w * h);
      const occupied = new Set([...this.chars.values()].filter(ch => ch.spot).map(ch => ch.spot.tile.join(',')));
      for (let i = 0; i < w * h; i++) {
        const cell = (startTile + i) % (w * h);
        const tx = x + cell % w, ty = y + Math.floor(cell / w);
        if (blocked[ty][tx] || occupied.has(`${tx},${ty}`)) continue;
        spot = { key: `${zone.id}:free:${c.id}`, tile: [tx, ty], face: 'down' };
        break;
      }
      spot ||= { key: `${zone.id}:free:${c.id}`, tile: zone.spots[0].slice(0, 2), face: 'down' };
    }
    this.spotOwner.set(spot.key, c.id);
    c.spot = spot;
    this.walk(c, spot.tile);
  }

  walk(c, tile) {
    c.path = findPath(tileOf(c.x, c.y), tile).map(feet);
  }

  nearbyAction(journals) {
    const c = this.captain;
    if (c.restSpot) return { type: 'wake', label: '해먹에서 일어나기' };
    const [x,y] = tileOf(c.x,c.y);
    let sailor, distance = Infinity;
    for (const mate of this.chars.values()) {
      if (mate.leaving || mate.agent.activity !== 'waiting') continue;
      const [mx,my] = tileOf(mate.x,mate.y);
      const d = Math.hypot(c.x-mate.x,c.y-mate.y);
      if (Math.abs(x-mx)+Math.abs(y-my) <= 1 && d < distance) {
        sailor = mate; distance = d;
      }
    }
    if (sailor) return { type:'sailor', id:sailor.id, label:sailorTitle(sailor.agent) + ' · 호출 사유 보기' };
    let best;
    for (const [type,tx,ty,w,h] of interactiveFurniture) {
      if (!journals && (type === 'chart' || type === 'helmWheel' || type === 'workbench' || type === 'tools' || type === 'calendar')) continue;
      const d = Math.max(tx-x,0,x-tx-w+1) + Math.max(ty-y,0,y-ty-h+1);
      if (d <= 1 && (!best || d < best.distance)) best = { type, label:actionNames[type], tx, ty, w, distance:d };
    }
    return best;
  }

  toggleHammock(target) {
    const c = this.captain;
    c.path = [];
    if (c.restSpot) {
      Object.assign(c,c.restSpot);
      c.restSpot = null;
      c.agent.activity = 'captain';
    } else {
      c.restSpot = { x:c.x, y:c.y, dir:c.dir };
      Object.assign(c,feet([target.tx+(target.w-1)/2,target.ty]),{ dir:'down', walking:false });
      c.agent.activity = 'idle';
    }
  }

  // Walk the captain to whatever is at a world point: furniture he can use is
  // approached and its name returned, so the caller can use it on arrival.
  captainTo(wx, wy) {
    const c = this.captain;
    if (c.restSpot) this.toggleHammock();
    const [tx, ty] = tileOf(wx, wy);
    // Furniture stands on a deck and rises above it; a click anywhere on it counts.
    const thing = interactiveFurniture.find(([, x, y, w, h]) => tx >= x && tx < x + w && ty >= y - 2 && ty < y + h);
    const deck = deckFor(ty), [l, r] = SPANS[deck];
    const from = c.path.length ? tileOf(c.path[0].x, c.path[0].y) : tileOf(c.x, c.y);
    const route = routeTo(blocked, from, thing ? thing.slice(1) : [Math.max(l, Math.min(r, tx)), deck]);
    if (!route) return null;
    c.path = [...c.path.slice(0, 1), ...route.map(feet)];
    c.errand = thing?.[0] || null;
    c.auto = true;
    c.climb = null;
    this.following = c.id;
    return c.errand;
  }

  steerCaptain(dir) {
    const c = this.captain;
    if (c.auto || (c.climb && c.climb !== dir)) { c.path.length = Math.min(c.path.length, 1); c.auto = false; c.errand = null; c.climb = null; }
    if (c.path.length || c.restSpot) return;
    const [dx, dy] = { left: [-1,0], right: [1,0], up: [0,-1], down: [0,1] }[dir];
    const [tx, ty] = tileOf(c.x, c.y);
    if (dx) c.dir = dir;
    if (blocked[ty + dy]?.[tx + dx] === false) {
      c.path.push(feet([tx + dx, ty + dy]));
      this.following = c.id;
      return;
    }
    // Up or down away from a ladder: walk to the nearest one and climb a deck.
    const next = DECKS[DECKS.indexOf(ty) + dy];
    if (!dy || next === undefined) return;
    const [l, r] = SPANS[next];
    const route = routeTo(blocked, [tx, ty], [l, next, r - l + 1, 1]);
    if (!route?.length) return;
    c.path = route.map(feet);
    c.climb = dir;
    this.following = c.id;
  }

  step(dt) {
    this.t += dt;
    if (this.captainDirection) this.steerCaptain(this.captainDirection);
    for (const c of [this.captain, ...this.chars.values()]) {
      if (c.pending && !c.leaving && this.t - c.pending.at >= (c.pending.zone === zoneFor('thinking') ? THINK_DELAY : MOVE_DELAY)) {
        this.sendTo(c, c.pending.zone);
        c.pending = null;
      }
      c.alpha = c.leaving ? c.alpha : Math.min(1, c.alpha + dt * 3);
      if (c.path[0]) {
        // Spend the whole frame's stride, tile after tile, so a held key or a
        // long route never pauses at tile centres.
        const captain = c === this.captain;
        let move = (captain ? CAPTAIN_SPEED : SPEED) * dt;
        while (move > 0 && c.path[0]) {
          const target = c.path[0];
          const dx = target.x - c.x, dy = target.y - c.y;
          const dist = Math.hypot(dx, dy);
          if (Math.abs(dx) > Math.abs(dy)) c.dir = dx > 0 ? 'right' : 'left';
          else if (dy !== 0) c.dir = dy > 0 ? 'down' : 'up';
          if (dist > move) { c.x += (dx / dist) * move; c.y += (dy / dist) * move; break; }
          c.x = target.x; c.y = target.y; c.path.shift(); move -= dist;
          if (captain && !c.path.length) {
            if (c.auto) {
              c.auto = false;
              const errand = c.errand;
              c.errand = null;
              if (errand) this.onArrive?.(errand);
            } else {
              c.climb = null;
              if (this.captainDirection) this.steerCaptain(this.captainDirection);
            }
          }
        }
        c.walking = true;
      } else {
        c.walking = false;
        if (c.spot) c.dir = c.spot.face;
        if (c.leaving) {
          c.alpha -= dt * 2;
          if (c.alpha <= 0) {
            this.chars.delete(c.id);
            if (this.selected === c.id) this.selected = null;
            if (this.following === c.id) this.following = null;
          }
        }
      }
    }
    if ([...this.chars.values()].some(c => c.agent.activity === 'thinking' && atWork(c))) this.chartTime += dt;
    // Camera: follow the selected character, or glide to a target.
    const f = this.following === this.captain.id ? this.captain : this.chars.get(this.following);
    if (f) this.camTarget = { x: f.x - this.view.w / 2 / this.cam.zoom, y: f.y - 24 - this.view.h / 2 / this.cam.zoom };
    if (this.camTarget) {
      const k = 1 - Math.exp(-dt * 6);
      this.cam.x += (this.camTarget.x - this.cam.x) * k;
      this.cam.y += (this.camTarget.y - this.cam.y) * k;
      this.clamp();
      if (!f && Math.hypot(this.camTarget.x - this.cam.x, this.camTarget.y - this.cam.y) < 0.5) this.camTarget = null;
    }
  }

  frameFor(c) {
    const activity = c.agent.activity;
    if (c.walking) return { row: `walk_${c.dir}`, frame: Math.floor(this.t * 8) % 4 };
    if (WORKING.has(activity)) {
      if (c.dir === 'down' || c.dir === 'up') return { row: `work_${c.dir}`, frame: Math.floor(this.t * 4) % 4 };
      return { row: `walk_${c.dir}`, frame: 0 };
    }
    if (activity === 'idle') return { row: 'idle_down', frame: 3 };
    if (c.dir === 'down') return { row: 'idle_down', frame: Math.floor(this.t * 2) % 3 };
    return { row: `walk_${c.dir}`, frame: 0 };
  }

  // ---- Drawing ------------------------------------------------------------

  render() {
    const { ctx, sprites, view, cam } = this;
    const k = cam.zoom * view.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Sky above the waterline and sea below it, past the ends of the world too.
    const water = Math.max(0, Math.min(this.canvas.height, Math.round((WATERLINE * TILE - cam.y) * k)));
    ctx.fillStyle = SKY_COLOR;
    ctx.fillRect(0, 0, this.canvas.width, water);
    ctx.fillStyle = SEA_COLOR;
    ctx.fillRect(0, water, this.canvas.width, this.canvas.height - water);
    ctx.setTransform(k, 0, 0, k, -cam.x * k, -cam.y * k);
    ctx.imageSmoothingEnabled = false;

    // Static layer: only the visible part.
    const vx = Math.max(0, cam.x), vy = Math.max(0, cam.y);
    const vw = Math.min(WORLD_W - vx, view.w / cam.zoom + 2), vh = Math.min(WORLD_H - vy, view.h / cam.zoom + 2);
    ctx.drawImage(this.floor, vx * this.scale, vy * this.scale, vw * this.scale, vh * this.scale, vx, vy, vw, vh);

    drawSky(ctx, this.scene, this.t, cam.x, cam.y, view.w / cam.zoom, view.h / cam.zoom);
    drawDeckLight(ctx, this.scene, this.t);
    drawDeckDetails(ctx, this.t, this.chartTime, this.bellAt);

    // Props and characters, back to front.
    const items = [{ y: this.captain.y, c: this.captain }];
    for (const p of this.props) items.push({ y: p.y * TILE, p });
    for (const c of this.chars.values()) items.push({ y: c.y, c });
    items.sort((a, b) => a.y - b.y);
    const left = cam.x - 128, right = cam.x + view.w / cam.zoom + 128, top = cam.y - 160, bottom = cam.y + view.h / cam.zoom + 160;
    for (const it of items) {
      if (it.p) {
        const { p } = it;
        if ((p.x + p.w) * TILE < left || p.x * TILE > right || (p.y + p.h) * TILE < top || p.y * TILE > bottom) continue;
        this.drawProp(p);
      } else if (it.c.x > left && it.c.x < right && it.c.y > top && it.c.y < bottom) {
        this.drawChar(it.c);
      }
    }

    // Screen-space text: sharp and the same size at every zoom.
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    const occupied = [];
    const visible = [];
    if (cam.zoom >= 0.45) this.drawZoneLabels(occupied);
    for (const c of [this.captain, ...this.chars.values()]) {
      c.plate = null;
      if (c.alpha <= 0) continue;
      const s = this.toScreen(c.x, c.y);
      if (s.x < -150 || s.y < -150 || s.x > view.w + 150 || s.y > view.h + 150) continue;
      ctx.globalAlpha = Math.max(0, c.alpha);
      const scale = (c.agent.kind === 'subagent' ? SUB_SCALE : 1) * cam.zoom;
      const half = Math.max(19, 20 * scale);
      const head = s.y - FEET * scale - 46;
      occupied.push({ x: s.x - half, y: head, w: half * 2, h: s.y - head + 1 });
      visible.push({ c, s });
      if (!c.leaving && c !== this.captain) this.drawBubble(c, s);
      ctx.globalAlpha = 1;
    }
    visible.sort((a, b) => Number(b.c.id === this.selected) - Number(a.c.id === this.selected) || a.s.y - b.s.y || a.s.x - b.s.x);
    for (const { c, s } of visible) {
      ctx.globalAlpha = c.alpha;
      this.drawName(c, s, occupied);
    }
    ctx.globalAlpha = 1;
  }

  drawProp(p) {
    const { ctx } = this;
    const img = this.sprites.props[p.type];
    const meta = this.sprites.manifest.props[p.type];
    const cx = (p.x + p.w / 2) * TILE, by = (p.y + p.h) * TILE;
    if (!img || !meta) {
      // Art not drawn yet: a plain block keeps the layout readable.
      ctx.fillStyle = 'rgba(90, 70, 110, 0.35)';
      ctx.beginPath(); ctx.roundRect(p.x * TILE + 3, p.y * TILE + 3, p.w * TILE - 6, p.h * TILE - 6, 6); ctx.fill();
      return;
    }
    // Art wider than its footprint (plus a little overhang) is scaled down to fit.
    const fit = Math.min(1, (p.w + 0.6) * TILE / (meta.w / this.scale));
    const w = (meta.w / this.scale) * fit, h = (meta.h / this.scale) * fit;
    if (!p.seat) {
      ctx.fillStyle = 'rgba(60, 40, 80, 0.16)';
      ctx.beginPath(); ctx.ellipse(cx, by - 3, w * 0.46, Math.min(9, h * 0.12), 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.save();
    ctx.translate(cx, by-h);
    if (p.type === 'bell' && this.t-this.bellAt < 1) {
      const elapsed = this.t-this.bellAt;
      ctx.rotate(Math.sin(elapsed*16)*(1-elapsed)*0.22);
    }
    ctx.drawImage(img,-w/2,p.seat ? 4 : 0,w,h);
    ctx.restore();
  }

  drawChar(c) {
    const { ctx, sprites } = this;
    const m = sprites.manifest.character;
    const { row, frame } = this.frameFor(c);
    const r = m.rows.indexOf(row);
    const s = c.agent.kind === 'subagent' ? SUB_SCALE : 1;
    const size = CHAR * s;
    ctx.globalAlpha = Math.max(0, c.alpha);
    // Ground shadow, plus a ring when selected or hovered.
    ctx.fillStyle = 'rgba(40, 30, 60, 0.22)';
    ctx.beginPath(); ctx.ellipse(c.x, c.y - 1, 13 * s, 5 * s, 0, 0, Math.PI * 2); ctx.fill();
    if (c.id === this.selected || c.id === this.hover) {
      ctx.strokeStyle = c.id === this.selected ? '#ffd84d' : 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(c.x, c.y - 1, 17 * s, 7 * s, 0, 0, Math.PI * 2); ctx.stroke();
    }
    const F = m.frame;
    const x = c.x - size / 2, y = c.y - FEET * s;
    ctx.drawImage(sprites.chars[c.sprite], frame * F, r * F, F, F, x, y, size, size);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 32, size / 32);
    if (row === 'idle_down' && frame === 3) {
      ctx.translate(16,18); ctx.rotate(-70 * Math.PI / 180); ctx.translate(-16,-18);
    }
    if (row === 'walk_right') { ctx.translate(32,0); ctx.scale(-1,1); }
    const bob = row.startsWith('walk_') ? frame % 2 : 0;
    for (const [bx, by, bw, bh, color] of c.costume) {
      ctx.fillStyle = color;
      ctx.fillRect(bx, by + bob, bw, bh);
    }
    ctx.restore();
    if (atWork(c)) drawHandwork(ctx, c.agent.activity, c.x, c.y, s, this.t);
    c.box = { x: c.x - 16 * s, y: y + 4 * s, w: 32 * s, h: size - 4 * s };
    ctx.globalAlpha = 1;
  }

  drawName(c, s, labels) {
    const { ctx } = this;
    ctx.font = `700 13px ${FONT}`;
    const title = sailorTitle(c.agent);
    if (c.nameTag?.title !== title) {
      const glyphs = Array.from(title).slice(0, 32);
      while (glyphs.length && ctx.measureText(glyphs.join('') + '…').width > 164) glyphs.pop();
      const prefix = glyphs.join('');
      const name = prefix.length < title.length ? prefix + '…' : prefix;
      c.nameTag = { title, name, width: Math.ceil(ctx.measureText(name).width) + 22 };
    }
    const { name, width: w } = c.nameTag;
    const h = 23;
    const plate = placeName(s, w, h, this.view, labels);
    if (!plate) return;
    c.plate = plate;
    labels.push(plate);
    const { x, y } = plate;
    const color = c === this.captain ? '#f4c665' : c.band[0][4];
    ctx.fillStyle = '#18242c';
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 5); ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(x + 5, y + 5, 4, h - 10);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(name, x + 16, y + h / 2);
    ctx.textBaseline = 'alphabetic';
  }

  drawBubble(c, s) {
    const { ctx, sprites } = this;
    const fr = sprites.manifest.fx.rows.indexOf(c.agent.activity);
    if (fr < 0) return;
    const scale = c.agent.kind === 'subagent' ? SUB_SCALE : 1;
    const head = (FEET - 4) * scale * this.cam.zoom; // screen px from feet to top of head
    const bob = Math.round(Math.sin(this.t * 3 + (hash(c.id) % 7)) * 2);
    const size = 32, x = Math.round(s.x - size / 2), y = Math.round(s.y - head - size - 10 + bob);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(40, 30, 60, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(x, y, size, size, 10); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(s.x - 5, y + size - 0.5); ctx.lineTo(s.x, y + size + 6); ctx.lineTo(s.x + 5, y + size - 0.5); ctx.closePath(); ctx.fill();
    const fx = sprites.manifest.fx.size;
    ctx.drawImage(sprites.fx, 0, fr * fx, fx, fx, x + 4, y + 4, size - 8, size - 8);
  }

  drawZoneLabels(occupied) {
    const { ctx } = this;
    ctx.font = `700 13px ${FONT}`;
    ctx.textBaseline = 'middle';
    for (const z of [...ZONES, HOLD]) {
      const [x, y] = z.rect;
      const p = this.toScreen(x * TILE, y * TILE);
      if (p.x > this.view.w || p.y > this.view.h) continue;
      const w = Math.ceil(ctx.measureText(z.label).width) + 20;
      const px = Math.round(p.x + 8), py = Math.round(p.y + 8);
      occupied.push({ x: px, y: py, w, h: 24 });
      ctx.fillStyle = 'rgba(49, 45, 40, 0.88)';
      ctx.beginPath(); ctx.roundRect(px, py, w, 24, 12); ctx.fill();
      ctx.fillStyle = '#fff0c7';
      ctx.fillText(z.label, px + 10, py + 12.5);
    }
    ctx.textBaseline = 'alphabetic';
  }

  // Small overview of the whole office with every agent and the visible area.
  renderMinimap(mini) {
    const mctx = mini.getContext('2d');
    const k = mini.width / WORLD_W;
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.imageSmoothingEnabled = true;
    mctx.drawImage(this.floor, 0, 0, mini.width, mini.height);
    mctx.fillStyle = 'rgba(70, 55, 95, 0.35)';
    for (const p of this.props) if (!p.seat) mctx.fillRect(p.x * TILE * k, p.y * TILE * k, p.w * TILE * k, p.h * TILE * k);
    for (const c of this.chars.values()) {
      const x = c.x * k, y = (c.y - 10) * mini.height / WORLD_H;
      const signal = c.agent.activity === 'waiting' || c.agent.activity === 'idle';
      if (signal) {
        mctx.fillStyle = '#fff2ce';
        mctx.beginPath(); mctx.arc(x, y, 6, 0, Math.PI * 2); mctx.fill();
        const fx = this.sprites.manifest.fx;
        mctx.imageSmoothingEnabled = false;
        mctx.drawImage(this.sprites.fx, 0, fx.rows.indexOf(c.agent.activity) * fx.size, fx.size, fx.size,
          Math.round(x) - 6, Math.round(y) - 6, 12, 12);
      } else {
        mctx.fillStyle = SOURCE_COLOR[c.agent.source] || '#ac8e77';
        mctx.beginPath(); mctx.arc(x, y, c.agent.kind === 'subagent' ? 2.5 : 3.5, 0, Math.PI * 2); mctx.fill();
      }
      if (c.id === this.selected) {
        mctx.strokeStyle = '#fff5a8'; mctx.lineWidth = 1.8;
        mctx.beginPath(); mctx.arc(x, y, signal ? 7.5 : 5.5, 0, Math.PI * 2); mctx.stroke();
      }
    }
    mctx.strokeStyle = '#ffffff';
    mctx.lineWidth = 2;
    mctx.strokeRect(this.cam.x * k, this.cam.y * k, (this.view.w / this.cam.zoom) * k, (this.view.h / this.cam.zoom) * k);
  }

  hit(x, y) {
    const point = this.toScreen(x, y);
    for (const c of this.chars.values()) {
      const p = c.plate;
      if (!c.leaving && p && point.x >= p.x && point.x <= p.x + p.w && point.y >= p.y && point.y <= p.y + p.h) return c;
    }
    const list = [...this.chars.values()].filter((c) => c.box && !c.leaving).sort((a, b) => b.y - a.y);
    return list.find((c) => x >= c.box.x && x <= c.box.x + c.box.w && y >= c.box.y && y <= c.box.y + c.box.h + 10) || null;
  }
}
