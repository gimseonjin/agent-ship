// The ship seen from the side, cut open down the keel. Crew stand on three
// decks (one walkable row of tiles each) and climb ladders between them.
export const TILE = 32;
export const COLS = 56;
export const ROWS = 19;

// Walkable row of each deck, top to bottom; the deck's floor is the row below.
export const DECKS = [6, 10, 14];
// Walkable tiles on each deck, inclusive.
export const SPANS = { 6: [4, 51], 10: [4, 51], 14: [7, 48] };
// A ladder joins the deck at `top` with the deck at `bottom` through column x.
export const LADDERS = [
  { x: 17, top: 6, bottom: 10 }, { x: 36, top: 6, bottom: 10 },
  { x: 20, top: 10, bottom: 14 }, { x: 34, top: 10, bottom: 14 },
];
// Outer hull, [left, right) in tiles, from the top deck's floor down to the keel.
export const HULL = {
  7: [3, 53], 8: [3, 53], 9: [3, 53], 10: [3, 53], 11: [4, 52], 12: [5, 51],
  13: [5, 51], 14: [6, 50], 15: [7, 49], 16: [9, 47], 17: [13, 43],
};
export const WATERLINE = 12.5;      // in tiles; the sea fills everything below
export const MAST = [27, 0];        // main mast column and its top row
export const DOOR = [24, 6];        // where crew come aboard

export function onDeck(x, y) {
  const span = SPANS[y];
  if (span && x >= span[0] && x <= span[1]) return true;
  return LADDERS.some((l) => l.x === x && y > l.top && y < l.bottom);
}

// The deck a world row belongs to: its room, plus the floor beneath it.
export function deckFor(row) {
  return DECKS.find((d) => row <= d + 1) ?? DECKS.at(-1);
}

const along = (from, to, y, step = 1) => {
  const out = [];
  for (let x = from; x <= to; x += step) out.push([x, y, 'down']);
  return out;
};

export const ZONES = [
  { id: 'helm', label: '당직 조타실', activities: ['waiting'], rect: [4, 4, 12, 3], spots: along(5, 14, 6) },
  { id: 'signal', label: '기류 신호실', activities: ['mcp'], rect: [38, 4, 13, 3], spots: along(39, 50, 6) },
  { id: 'library', label: '항해 서고', activities: ['reading', 'searching'], rect: [4, 8, 8, 3], spots: along(5, 10, 10) },
  { id: 'think', label: '중앙 작전실', activities: ['thinking'], rect: [12, 8, 21, 3], spots: along(12, 32, 10) },
  { id: 'muster', label: '선원 회의실', activities: ['subagent'], rect: [33, 8, 9, 3], spots: along(34, 40, 10) },
  { id: 'bench', label: '목수 공방', activities: ['editing', 'talking'], rect: [42, 8, 10, 3], spots: along(43, 50, 10) },
  { id: 'bunks', label: '선원 침실', activities: ['idle'], rect: [7, 12, 14, 3], spots: along(8, 18, 14, 2) },
  { id: 'capstan', label: '닻 기관실', activities: ['running'], rect: [21, 12, 12, 3], spots: along(22, 31, 14) },
];
// Rooms with no crew activity: drawn and labelled, nobody is sent there.
export const HOLD = { id: 'hold', label: '화물칸', rect: [33, 12, 16, 3] };

export const SEATS = new Set(['hammock']);
export const FLAT = new Set();
// Sprite furniture stands on a deck's walkable row; crew pass in front of it.
export const FURNITURE = [
  ['helmWheel', 5, 6, 2, 1], ['signalMast', 40, 6, 2, 1],
  ['chartShelf', 5, 10, 3, 1], ['bell', 39, 10, 2, 1], ['workbench', 44, 10, 4, 1],
  ...[8, 10, 12, 14, 16, 18].map((x) => ['hammock', x, 14, 2, 1]),
  ['capstan', 26, 14, 2, 1],
  ['barrel', 21, 6, 1, 1], ['barrel', 22, 6, 1, 1], ['coil', 32, 6, 1, 1],
  ['barrel', 38, 14, 1, 1], ['barrel', 39, 14, 1, 1], ['barrel', 45, 14, 1, 1], ['coil', 42, 14, 1, 1],
];
// Drawn fittings, mostly hung on the back wall above the same walkable row.
export const FITTINGS = [
  ['orders', 9, 6, 2, 1], ['calendar', 11, 6, 2, 1], ['flags', 46, 6, 2, 1],
  ['books', 9, 10, 2, 1], ['chart', 19, 10, 7, 1], ['meeting', 35, 10, 2, 1],
  ['tools', 48, 10, 3, 1], ['locker', 46, 14, 2, 1],
];

export function buildBlocked() {
  return Array.from({ length: ROWS }, (_, y) => Array.from({ length: COLS }, (_, x) => !onDeck(x, y)));
}

// Shortest walk from `from` to a free tile touching the rect [x, y, w, h]: the
// rect itself when it is open floor, else the nearest tile beside it. Returns
// the tiles to step through (without `from`), or null when nothing is reachable.
export function routeTo(blocked, from, [rx, ry, rw = 1, rh = 1]) {
  const gap = (x, y) => Math.max(rx - x, 0, x - rx - rw + 1) + Math.max(ry - y, 0, y - ry - rh + 1);
  const key = (x, y) => y * COLS + x;
  const prev = new Map([[key(...from), null]]);
  const queue = [from];
  let best = null;
  for (let i = 0; i < queue.length; i++) {
    const [x, y] = queue[i];
    const d = gap(x, y);
    if (d === 0) { best = queue[i]; break; }
    if (d === 1 && !best) best = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || blocked[ny][nx] || prev.has(key(nx, ny))) continue;
      prev.set(key(nx, ny), [x, y]);
      queue.push([nx, ny]);
    }
  }
  if (!best) return null;
  const path = [];
  for (let p = best; p; p = prev.get(key(...p))) path.unshift(p);
  return path.slice(1);
}
