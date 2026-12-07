import { COLS, ROWS, TILE, DECKS, SPANS, LADDERS, HULL, WATERLINE, MAST, ZONES, HOLD, FITTINGS } from './office-map.js';

// Paint on an 8-pixel tile grid, then scale up: the ship cut open, seen side on.
const T = 8;
const W = COLS * T, H = ROWS * T;
export const SKY_COLOR = '#8cc3d9';
export const SEA_COLOR = '#175673';
const WATER_Y = Math.round(WATERLINE * T);
const WALLS = {
  helm: '#7d5a45', signal: '#4f6878', library: '#4d6f63', think: '#41686a', muster: '#80544a',
  bench: '#6e5640', bunks: '#5f5b78', capstan: '#56606a', hold: '#5a4734',
};

function noise(x, y) {
  let n = Math.imul(x + 193, 73856093) ^ Math.imul(y + 17, 19349663);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return (n ^ (n >>> 16)) >>> 0;
}

const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
};

export function paintStatic(_sprites, scale) {
  const art = document.createElement('canvas');
  art.width = W; art.height = H;
  const ctx = art.getContext('2d');
  const box = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  const line = (x1, y1, x2, y2, color) => {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1);
    for (let i = 0; i <= steps; i++) box(Math.round(x1 + (x2 - x1) * i / steps), Math.round(y1 + (y2 - y1) * i / steps), 1, 1, color);
  };

  // Sky, paler toward the horizon, with a few slow clouds.
  box(0, 0, W, WATER_Y, SKY_COLOR);
  for (const [dy, color] of [[10, '#97cadd'], [6, '#a3d1e1'], [3, '#b2d9e5']]) box(0, WATER_Y - dy, W, dy, color);
  for (const [cx, cy, cw] of [[30, 10, 34], [120, 22, 24], [300, 8, 40], [400, 26, 28], [196, 4, 18]]) {
    box(cx, cy, cw, 4, '#eef6f6'); box(cx + 4, cy - 3, cw - 12, 3, '#f6fbfa'); box(cx + 2, cy + 4, cw - 4, 1, '#cfe3e8');
  }
  // Sea from the waterline down, with drifting ripples.
  box(0, WATER_Y, W, H - WATER_Y, SEA_COLOR);
  box(0, WATER_Y, W, 1, '#6fb6c4');
  box(0, WATER_Y + 1, W, 1, '#3a8ea3');
  for (let y = WATER_Y + 4; y < H; y += 4) for (let x = 0; x < W; x += 7) {
    const n = noise(x, y);
    if (n % 4) continue;
    const length = 2 + n % 6;
    box(x + n % 6, y + n % 3, length, 1, y < WATER_Y + 16 ? '#2f7f97' : '#21667f');
  }

  // Masts and sails stand behind the top deck.
  const sail = (x, y, w, h) => {
    box(x - 2, y - 2, w + 4, 2, '#5a3b2a');
    for (let j = 0; j < h; j++) {
      const bulge = Math.round(Math.sin(j / h * Math.PI) * 2);
      box(x - bulge, y + j, w + bulge * 2, 1, j % 6 === 5 ? '#d9c9a2' : '#efe3c2');
    }
    box(x - 2, y + h, w + 4, 1, '#5a3b2a');
  };
  const mastX = MAST[0] * T + 3;
  sail(mastX - 26, 8, 56, 15);
  sail(mastX - 20, 28, 44, 15);
  box(mastX, MAST[1] * T + 2, 3, 7 * T - 2, '#5d3d2a'); box(mastX, MAST[1] * T + 2, 1, 7 * T - 2, '#a0703f');
  box(mastX - 3, 24, 9, 3, '#4a3022');
  const mizzen = 10 * T + 3;
  sail(mizzen - 16, 8, 32, 12);
  box(mizzen, 4, 3, 26, '#5d3d2a'); box(mizzen, 4, 1, 26, '#a0703f');
  // Rigging from the mastheads down to the rails.
  line(mastX + 1, 3, 4 * T, 7 * T - 2, '#4a3a30'); line(mastX + 1, 3, 52 * T, 7 * T - 2, '#4a3a30');
  line(mizzen + 1, 5, 3 * T, 7 * T - 2, '#4a3a30');
  // Bowsprit and a pennant line to the foremast top.
  line(52 * T, 7 * T - 4, 56 * T - 1, 5 * T, '#5d3d2a'); line(52 * T, 7 * T - 3, 56 * T - 1, 5 * T + 1, '#5d3d2a');
  line(mastX + 1, 3, 56 * T - 1, 5 * T, '#4a3a30');

  // Hull: dark strakes all round, then cut away to show the decks inside.
  for (const [row, [l, r]] of Object.entries(HULL)) {
    for (let y = row * T; y < row * T + T; y++) {
      for (let x = l * T; x < r * T; x++) {
        const strake = Math.floor(y / 3);
        let color = (noise(Math.floor((x + strake * 11) / 13), strake) % 3) ? '#6b4430' : '#5f3b29';
        if (y % 3 === 0) color = '#4a2d1f';
        box(x, y, 1, 1, color);
      }
    }
  }
  // Stern and bow timbers close the ends.
  for (let j = 0; j < 4; j++) box(3 * T - 6 + j, 7 * T - j * 6, 6, j * 6 + 30, j % 2 ? '#5f3b29' : '#6b4430');
  for (let j = 0; j < 6; j++) box(53 * T, 7 * T + j * 4, 8 - j, 4, '#5f3b29');
  box(53 * T, 5 * T, 4, 2 * T, '#6b4430');
  // Rail along the top deck with posts.
  for (const [from, to] of [[3, 4], [16, 38], [51, 53]]) {
    box(from * T, 6 * T + 1, (to - from) * T, 2, '#8c5a3a'); box(from * T, 6 * T + 1, (to - from) * T, 1, '#c99a63');
    for (let x = from * T; x <= to * T; x += 6) box(x, 6 * T + 1, 1, 7, '#6b4430');
  }

  // Rooms: back walls with plank seams, wainscot and a lamp hook.
  const room = (id, [rx, ry, rw, rh]) => {
    const color = WALLS[id];
    const x = rx * T, y = ry * T, w = rw * T, h = rh * T;
    box(x, y, w, h, color);
    for (let px = x + 3; px < x + w; px += 6) box(px, y, 1, h, shade(color, 0.85));
    for (let py = y + 2; py < y + h; py += 7) for (let px = x; px < x + w; px += 12) box(px + (py % 12), py, 3, 1, shade(color, 1.12));
    box(x, y + h - 6, w, 6, shade(color, 0.72));
    box(x, y + h - 6, w, 1, shade(color, 1.25));
    box(x, y, w, 2, shade(color, 0.6));
  };
  for (const z of [...ZONES, HOLD]) room(z.id, z.rect);
  // The top-deck cabins get a roof and side posts.
  for (const id of ['helm', 'signal']) {
    const [rx, ry, rw] = ZONES.find((z) => z.id === id).rect;
    box(rx * T - 3, ry * T - 4, rw * T + 6, 4, '#6b4430'); box(rx * T - 3, ry * T - 4, rw * T + 6, 1, '#c99a63');
    box(rx * T - 3, ry * T - 6, rw * T + 6, 2, '#3e2a1f');
    for (const px of [rx * T - 2, (rx + rw) * T - 1]) box(px, ry * T, 3, 3 * T, '#6b4430');
  }
  // Bulkheads between neighbouring rooms, each with an open doorway frame.
  const rooms = [...ZONES, HOLD].filter((z) => z.rect[1] > 6);
  for (const z of rooms) {
    const [rx, ry, , rh] = z.rect;
    if (!rooms.some((o) => o !== z && o.rect[1] === ry && o.rect[0] + o.rect[2] === rx)) continue;
    const x = rx * T, y = ry * T;
    box(x - 2, y, 4, rh * T, '#5f3b29'); box(x - 1, y, 1, rh * T, '#a0703f');
    box(x - 6, y + 4, 12, 2, '#5f3b29');
  }

  // Deck floors: planked tops over heavy beams.
  for (const deck of DECKS) {
    const fy = (deck + 1) * T;
    const [l, r] = deck === DECKS[0] ? [3, 53] : HULL[deck + 1];
    for (let x = l * T; x < r * T; x++) {
      const lane = Math.floor(x / 11);
      box(x, fy, 1, 2, x % 11 === 0 ? '#8a5a38' : (noise(lane, deck) % 2 ? '#c99a63' : '#bf8f5a'));
    }
    box(l * T, fy + 2, (r - l) * T, 1, '#6e4630');
    for (let x = l * T + 4; x < r * T; x += 16) box(x, fy + 3, 4, 5, '#4f3222');
  }
  // Inner hull walls at each deck's ends.
  for (const deck of DECKS.slice(1)) {
    const [l, r] = SPANS[deck];
    for (const x of [l * T - 3, (r + 1) * T]) box(x, (deck - 2) * T, 3, 3 * T, '#4a2d1f');
  }

  // Ladders through hatches between decks.
  for (const { x, top, bottom } of LADDERS) {
    const lx = x * T, y1 = (top + 1) * T, y2 = (bottom + 1) * T;
    box(lx, y1, T, 3, '#2c1c14');
    box(lx + 1, y1 - 2, 1, y2 - y1 + 2, '#7a5034'); box(lx + 6, y1 - 2, 1, y2 - y1 + 2, '#7a5034');
    for (let y = y1; y < y2; y += 3) box(lx + 1, y, 6, 1, '#c99a63');
  }

  // Cargo in the hold: stacked crates and sacks.
  const crate = (x, y, w, h) => {
    box(x, y, w, h, '#8a6038'); box(x, y, w, 1, '#c99a63'); box(x, y + h - 1, w, 1, '#5a3b26');
    line(x, y, x + w - 1, y + h - 1, '#6b4a2c'); box(x, y, 1, h, '#5a3b26'); box(x + w - 1, y, 1, h, '#5a3b26');
  };
  const floor = 15 * T;
  crate(41 * T, floor - 9, 10, 9); crate(42 * T + 3, floor - 17, 9, 8); crate(43 * T + 4, floor - 9, 10, 9);
  crate(47 * T, floor - 8, 8, 8);
  for (const sx of [36 * T + 2, 37 * T]) { box(sx, floor - 6, 7, 6, '#c8b07a'); box(sx + 2, floor - 7, 3, 1, '#a08858'); }

  // Fittings sit on or hang above a deck's walkable row.
  for (const [type, tx, ty, tw] of FITTINGS) {
    const x = tx * T, w = tw * T, base = (ty + 1) * T;
    if (type === 'chart') {
      // A sea chart pinned to the wall, with islands and a plotted course.
      const y = base - 21;
      box(x, y, w, 13, '#5a3b26'); box(x + 1, y + 1, w - 2, 11, '#e2c993'); box(x + 2, y + 2, w - 4, 9, '#f1dfae');
      for (const [ix, iy] of [[8, 3], [26, 6], [44, 3]]) { box(x + ix, y + iy, 6, 3, '#78937a'); box(x + ix + 2, y + iy - 1, 3, 5, '#91a686'); }
      for (let n = 0; n < 40; n += 4) box(x + 10 + n, y + 6 + Math.round(2 * Math.sin(n / 6)), 2, 1, '#b0664c');
      box(x + 3, y - 1, 2, 2, '#c4553f'); box(x + w - 5, y - 1, 2, 2, '#c4553f');
      // A low chart table under it.
      box(x + 6, base - 5, w - 12, 2, '#8a5a38'); box(x + 8, base - 3, 1, 3, '#5a3b26'); box(x + w - 9, base - 3, 1, 3, '#5a3b26');
    } else if (type === 'books') {
      const spines = ['#54756d', '#ac6751', '#c7a36a', '#65647a'];
      box(x, base - 15, w, 15, '#5a3b26');
      for (const sy of [base - 14, base - 7]) {
        for (let n = 1; n < w - 1; n += 2) box(x + n, sy + (n % 3 === 0 ? 1 : 0), 2, 6 - (n % 3 === 0 ? 1 : 0), spines[(n + sy) % 4]);
        box(x, sy + 6, w, 1, '#8a5a38');
      }
    } else if (type === 'meeting' || type === 'orders') {
      const y = base - 18;
      box(x + 1, y, w - 2, 10, '#5a3b26'); box(x + 2, y + 1, w - 4, 8, '#9b7148');
      box(x + 3, y + 2, 5, 6, '#ebd5a4'); box(x + 9, y + 3, 4, 4, '#f1e2bb'); box(x + 4, y + 3, 3, 1, '#ab8a64');
      box(x + 5, y + 1, 1, 1, '#c4553f'); box(x + 10, y + 2, 1, 1, '#c4553f');
    } else if (type === 'flags') {
      line(x, base - 18, x + w - 1, base - 16, '#3e2a1f');
      for (let n = 0; n < 3; n++) {
        const fx = x + 1 + 5 * n, fy = base - 17 + Math.floor(n / 2);
        box(fx, fy, 4, 3, ['#ad514a', '#e0bb75', '#58868a'][n]); box(fx + 1, fy + 3, 2, 1, ['#ad514a', '#e0bb75', '#58868a'][n]);
      }
    } else if (type === 'calendar') {
      // A wall calendar: red binding, rings and a page of days.
      const y = base - 19;
      box(x + 3, y, w - 6, 12, '#f1dfae'); box(x + 3, y, w - 6, 3, '#ad514a');
      for (const rx of [x + 5, x + w - 7]) box(rx, y - 1, 1, 3, '#3d2e27');
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) box(x + 4 + c * 2, y + 5 + r * 2, 1, 1, (r === 1 && c === 2) ? '#ad514a' : '#8a7356');
    } else if (type === 'tools') {
      const y = base - 18;
      box(x, y, w, 9, '#7a5034'); box(x, y, w, 1, '#a0703f');
      line(x + 3, y + 7, x + 7, y + 2, '#c0cbba'); box(x + 6, y + 1, 4, 2, '#625248');
      box(x + 12, y + 2, 1, 6, '#8a6038'); box(x + 11, y + 2, 3, 2, '#9babb2');
      box(x + 17, y + 2, 5, 2, '#546369'); box(x + 19, y + 4, 1, 3, '#d8b075');
    } else if (type === 'locker') {
      box(x + 1, base - 8, w - 2, 8, '#6b4a2c'); box(x + 1, base - 8, w - 2, 1, '#a0703f');
      box(x + 1, base - 5, w - 2, 1, '#4a2d1f'); box(x + w / 2 - 1, base - 6, 2, 2, '#e3b36b');
    }
  }

  // Stern lantern and anchor at the bow.
  box(3 * T - 9, 5 * T, 4, 5, '#ffd27a'); box(3 * T - 10, 5 * T - 1, 6, 1, '#3e2a1f');
  const ax = 52 * T + 2, ay = 9 * T;
  box(ax, ay, 1, 9, '#3a3a40'); box(ax - 3, ay + 8, 7, 1, '#3a3a40'); box(ax - 3, ay + 6, 1, 2, '#3a3a40'); box(ax + 3, ay + 6, 1, 2, '#3a3a40');
  box(ax - 1, ay - 1, 3, 1, '#3a3a40');

  const canvas = document.createElement('canvas');
  canvas.width = COLS * TILE * scale; canvas.height = ROWS * TILE * scale;
  const out = canvas.getContext('2d');
  out.imageSmoothingEnabled = false;
  out.drawImage(art, 0, 0, canvas.width, canvas.height);
  return canvas;
}
