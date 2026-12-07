export const TILE = 32;
export const COLS = 40;
export const ROWS = 27;
export const DOOR = [19, 23];

// Portmost deck tile at each row. Starboard mirrors it about the keel.
export const HULL = [
  20, 19, 16, 14, 11, 9, 7, 6, 5, 4, 4, 3, 3, 3,
  3, 3, 3, 4, 4, 5, 5, 6, 6, 7, 8, 10, 20,
];

export function onDeck(x, y) {
  return y >= 0 && y < ROWS && x >= HULL[y] && x < COLS - HULL[y];
}

function spots(xs, ys, face = 'up') {
  return ys.flatMap((y) => xs.map((x) => [x, y, face]));
}

export const ZONES = [
  { id: 'signal', label: '기류 신호실', activities: ['mcp'], rect: [11, 4, 8, 4], spots: spots([12, 14, 16], [6, 7]) },
  { id: 'muster', label: '선원 회의실', activities: ['subagent'], rect: [21, 4, 8, 4], spots: spots([22, 24, 26], [6, 7]) },
  { id: 'library', label: '항해 서고', activities: ['reading', 'searching'], rect: [6, 8, 8, 5], spots: spots([8, 10, 12], [10, 12]) },
  { id: 'capstan', label: '닻 기관실', activities: ['running'], rect: [16, 8, 8, 5], spots: spots([17, 19, 21, 23], [9, 12]) },
  { id: 'bench', label: '목수 공방', activities: ['editing', 'talking'], rect: [26, 8, 8, 5], spots: spots([27, 29, 31], [10, 12]) },
  { id: 'think', label: '중앙 작전실', activities: ['thinking'], rect: [6, 13, 28, 6], spots: [...spots([9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31], [14, 18], 'down'), ...spots([12, 27], [16], 'down')] },
  { id: 'bunks', label: '선원 침실', activities: ['idle'], rect: [7, 19, 10, 5], spots: spots([9, 12, 15], [21, 23], 'down') },
  { id: 'helm', label: '당직 조타실', activities: ['waiting'], rect: [23, 19, 10, 5], spots: spots([24, 26, 28, 30], [21, 23], 'down') },
];

export const SEATS = new Set(['hammock']);
export const FLAT = new Set();
export const FURNITURE = [
  ['signalMast', 14, 5, 2, 1], ['bell', 24, 5, 2, 1],
  ['chartShelf', 8, 9, 4, 1], ['capstan', 19, 10, 2, 2], ['workbench', 27, 9, 4, 1],
  ...[9, 12, 15].flatMap((x) => [21, 23].map((y) => ['hammock', x, y, 2, 1])),
  ['helmWheel', 26, 20, 2, 1],
  ['barrel', 5, 14, 1, 1], ['barrel', 5, 15, 1, 1], ['barrel', 34, 14, 1, 1],
  ['coil', 34, 15, 1, 1], ['coil', 8, 7, 1, 1], ['barrel', 30, 7, 1, 1],
];

// A doorway is an opening in the same bulkhead that the renderer draws.
export const BULKHEADS = [
  { y: 8, from: 0, to: 39, doors: [12, 13, 25, 26] },
  { y: 13, from: 0, to: 39, doors: [10, 11, 19, 20, 28, 29] },
  { y: 19, from: 0, to: 39, doors: [10, 11, 19, 20, 28, 29] },
  { x: 20, from: 4, to: 7, doors: [6] },
  { x: 15, from: 9, to: 12, doors: [11] },
  { x: 24, from: 9, to: 12, doors: [11] },
  { x: 17, from: 20, to: 24, doors: [22] },
  { x: 22, from: 20, to: 24, doors: [22] },
];
export const FITTINGS = [
  ['chart', 16, 15, 8, 3], ['books', 8, 11, 3, 1],
  ['meeting', 22, 5, 2, 1], ['flags', 11, 5, 2, 1],
  ['tools', 29, 11, 3, 1], ['locker', 7, 20, 2, 1],
  ['orders', 29, 20, 2, 1], ['calendar', 31, 20, 2, 1],
];
export function wallTiles() {
  const tiles = [];
  for (const wall of BULKHEADS) {
    for (let i = wall.from; i <= wall.to; i++) {
      const x = wall.x ?? i, y = wall.y ?? i;
      if (onDeck(x, y) && !wall.doors.includes(i)) tiles.push([x, y]);
    }
  }
  return tiles;
}

export function buildBlocked() {
  const grid = Array.from({ length: ROWS }, (_, y) => Array.from({ length: COLS }, (_, x) => !onDeck(x, y)));
  for (const [x, y] of wallTiles()) grid[y][x] = true;
  for (const [type, x, y, w, h] of [...FURNITURE, ...FITTINGS]) {
    if (SEATS.has(type) || FLAT.has(type)) continue;
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) grid[j][i] = true;
  }
  return grid;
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
