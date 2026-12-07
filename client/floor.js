import { COLS, ROWS, HULL, onDeck, TILE, ZONES, wallTiles, FITTINGS } from './office-map.js';

const T = 8;
const W = COLS * T, H = ROWS * T;
export const SEA_COLOR = '#175673';
const boards = ['#b78050', '#c58e58', '#c69460', '#b88452', '#c08a56', '#c09661'];

function noise(x, y) {
  let n = Math.imul(x + 193, 73856093) ^ Math.imul(y + 17, 19349663);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return (n ^ (n >>> 16)) >>> 0;
}

export function paintStatic(_sprites, scale) {
  const art = document.createElement('canvas');
  art.width = W; art.height = H;
  const ctx = art.getContext('2d');
  const box = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  function line(x1, y1, x2, y2, color) {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1);
    for (let i = 0; i <= steps; i++) {
      box(Math.round(x1 + (x2 - x1) * i / steps), Math.round(y1 + (y2 - y1) * i / steps), 1, 1, color);
    }
  }

  box(0, 0, W, H, SEA_COLOR);
  // Short stepped shoals follow the hull; the frame edges meet the open ocean.
  for (let y = 4; y < H - 4; y += 2) {
    const left = HULL[Math.floor(y / T)] * T;
    const ripple = Math.round(2 * Math.sin(y / 9));
    for (const [reach, color] of [[18 + ripple, '#196880'], [10 + ripple, '#207e8a']]) {
      const width = Math.min(reach, left - 1);
      box(left - width, y, width, 2, color);
      box(W - left, y, width, 2, color);
    }
  }
  for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 7) {
    const n = noise(x, y);
    if (n % 4) continue;
    const px = x + n % 6, py = y + n % 3, length = 2 + n % 6;
    box(px, py, length, 1, '#266e89');
    box(px + length, py - 1, 2, 1, n % 5 === 0 ? '#58a4ad' : '#33899b');
  }

  for (let y = 1; y < ROWS - 1; y++) {
    const x = HULL[y] * T, w = W - 2 * x;
    box(x - 6, y * T + 5, w + 15, T + 5, '#4a9da1');
    box(x - 4, y * T + 5, w + 11, T + 3, '#10323e');
    box(x - 2, y * T + 1, w + 4, T + 6, '#3f3434');
    box(x - 1, y * T + 1, w + 2, T + 3, '#8a573f');
  }
  for (let y = 0; y < H; y++) {
    const tileY = Math.floor(y / T), left = HULL[tileY] * T, right = W - left;
    for (let x = left; x < right; x++) {
      const lane = Math.floor(x / 5), offset = (lane * 17) % 27;
      const row = Math.floor((y + offset) / 27);
      const shade = noise(lane, row) % boards.length;
      let color = boards[shade];
      if (x % 5 === 0 || (y + offset) % 27 === 0) color = '#a16e47';
      else if ((y + offset) % 27 === 1 && x % 5 === 1) color = '#806044';
      else if (x % 5 === 1 && noise(x, row) % 3) color = '#ce9d67';
      box(x, y, 1, 1, color);
    }
  }
  for (let y = 1; y < ROWS - 1; y++) {
    const left = HULL[y] * T, right = W - left;
    for (const x of [left, right - 3]) {
      box(x, y*T, 3, T, '#65443b'); box(x + 1, y*T, 1, T, '#e8bc7d');
      box(x - 1, y*T, 5, 2, '#795239'); box(x, y*T, 3, 1, '#f0cd8c');
    }
    for (let x = HULL[y]; x < COLS - HULL[y]; x++) {
      for (const dy of [-1, 1]) {
        if (onDeck(x, y + dy)) continue;
        const edge = y*T + (dy > 0 ? T - 2 : 0);
        box(x*T, edge, T, 2, '#6b4637'); box(x*T, edge, T, 1, '#e6b779');
      }
    }
  }

  const rugs = { library: '#50766a', muster: '#8e594b', think: '#44736f', bunks: '#676383', helm: '#896049' };
  for (const room of ZONES) {
    const color = rugs[room.id];
    if (!color) continue;
    const [x, y, w, h] = room.rect;
    const inset = room.id === 'think' ? 22 : 7;
    const l = x*T+inset, top = y*T+10, width = w*T-inset*2, height = h*T-14;
    box(l+2, top+2, width, height, '#865d47');
    box(l, top, width, height, color);
    for (const edge of [top+2, top+height-3]) {
      box(l+2, edge, width-4, 1, '#c0a47c');
      for (let xx=l+4; xx<l+width-4; xx+=6) box(xx, edge, 2, 1, color);
    }
    box(l+2, top+3, 1, height-6, '#c0a47c');
    box(l+width-3, top+3, 1, height-6, '#c0a47c');
  }

  // Timber caps and shadowed panels share the collision map's door openings.
  for (const [tx, ty] of wallTiles()) {
    const x=tx*T, y=ty*T;
    box(x, y+4, T, 5, '#926846');
    box(x, y+1, T, 6, '#654537');
    box(x, y+1, T, 2, '#d1a773');
    box(x, y, T, 1, '#674c41');
    box(x, y+4, T, 2, '#856148');
    if ((tx+ty)%3 === 0) {
      box(x+1, y, 2, 7, '#654b3f'); box(x+1, y+1, 1, 4, '#d6b988');
    }
  }

  for (const [type, tx, ty, tw, th] of FITTINGS) {
    const x=tx*T, y=ty*T, w=tw*T, h=th*T;
    box(x+2, y+2, w, h, '#795a47');
    box(x, y, w, h, '#523d33');
    box(x+1, y+1, w-2, h-3, '#ae8057');
    box(x+1, y+1, w-2, 1, '#dfbc83');
    if (type === 'chart') {
      // Rolled parchment, three islands, a plotted course, and a brass divider.
      box(x+3,y+3,w-6,h-7,'#dbbd85'); box(x+5,y+4,w-10,h-9,'#f1dfae');
      for (const offset of [3,w-5]) box(x+offset,y+2,2,h-5,'#edcd91');
      for (const [ix,iy] of [[10,7],[27,12],[42,6]]) {
        box(x+ix,y+iy,6,3,'#78937a'); box(x+ix+2,y+iy-1,3,5,'#91a686');
      }
      for(let n=0;n<34;n+=4) box(x+12+n,y+12+Math.round(3*Math.sin(n/6)),2,1,'#b0664c');
      line(x+48,y+17,x+54,y+9,'#926a43');line(x+54,y+9,x+56,y+17,'#926a43');
      for(const seatX of [x+8,x+w-12]) for(const seatY of [y-3,y+h]) {
        box(seatX,seatY,6,3,'#624434');box(seatX+1,seatY,4,2,'#b97956');
      }
    } else if (type === 'books') {
      const spines=['#54756d','#ac6751','#c7a36a','#65647a'];
      for(let n=2;n<w-2;n+=3) box(x+n,y+2,2,4,spines[(n+1)%4]);
    } else if (type === 'meeting' || type === 'orders') {
      box(x+3,y+2,6,4,'#ebd5a4');box(x+4,y+3,4,1,'#ab8a64');
      box(x+w-5,y+2,2,3,'#e0b869');
    } else if (type === 'flags') {
      for(let n=0;n<3;n++) {
        box(x+1+5*n,y+1,4,3,['#ad514a','#e0bb75','#58868a'][n]);
        box(x+2+5*n,y+4,2,1,'#e5c798');
      }
    } else if (type === 'calendar') {
      // A wall calendar: red binding, a parchment page and a ring of days.
      box(x+4,y+1,w-8,h-3,'#f1dfae'); box(x+4,y+1,w-8,4,'#ad514a');
      for (const rx of [x+9, x+w-11]) box(rx,y,2,3,'#3d2e27');
      for (let r=0;r<3;r++) for (let c=0;c<6;c++) box(x+8+c*8,y+8+r*6,4,3,(r===1&&c===3)?'#ad514a':'#b49a72');
    } else if (type === 'tools') {
      line(x+3,y+5,x+9,y+2,'#c0cbba');box(x+8,y+1,4,2,'#625248');
      box(x+14,y+2,5,2,'#546369');box(x+16,y+4,1,2,'#d8b075');
    } else {
      box(x+3,y+1,2,h-2,'#6a6457');box(x+w-5,y+1,2,h-2,'#6a6457');
      box(x+7,y+3,2,2,'#e3b36b');
    }
  }

  for (let y = 23*T+3; y < 25*T; y += 3) {
    box(W/2-7, y, 14, 1, '#875f43'); box(W/2-7, y+1, 14, 1, '#d6a56b');
  }
  // The foremast's black pennant carries an ivory skull.
  const px=20*T, py=1*T;
  box(px, py-4, 2, 22, '#593b2f'); box(px, py-4, 1, 22, '#d1a16a');
  // Folding ladder rests against the starboard end of the library shelf.
  const lx = 11*T + 2, ly = 9*T;
  line(lx, ly, lx-3, ly+12, '#654a38'); line(lx+5, ly, lx+2, ly+12, '#674935');
  line(lx+5, ly, lx+9, ly+12, '#946c47');
  for (let k=2;k<=11;k+=3) box(lx-Math.floor(k/4), ly+k, 6, 1, '#e1b67a');
  const canvas = document.createElement('canvas');
  canvas.width = COLS * TILE * scale; canvas.height = ROWS * TILE * scale;
  const out = canvas.getContext('2d');
  out.imageSmoothingEnabled = false;
  out.drawImage(art, 0, 0, canvas.width, canvas.height);
  return canvas;
}
