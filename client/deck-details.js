import { FITTINGS, ZONES, MAST, WATERLINE } from './office-map.js';
// Geometry uses the same 32-pixel source frame as the sailor sheets.
const colors = ['#f2a35e', '#76cbbf', '#f1cd65', '#b097df', '#f09291', '#9dbce7', '#aad57e'];

export function hatBand(seed, sprite) {
  const top = sprite % 2 ? 9 : 8;
  const parts = [[10, top, 13, 2, colors[seed % colors.length]]];
  const spacing = 3 + ((seed >>> 8) % 4);
  for (let x = 11; x < 22; x += spacing) parts.push([x, top, 1, 2, '#fff0ce']);
  return parts;
}

export function atWork(c) {
  return !c.leaving && !c.walking && !c.path.length && !c.agent.stay && c.spot &&
    c.spot.key.split(':')[0] === c.workZone;
}

export function drawHandwork(ctx, activity, x, y, scale, phase) {
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.scale(scale * 2, scale * 2);
  const box = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  const stroke = Math.floor(phase * 4) % 8;
  const reach = stroke < 4 ? stroke : 7 - stroke;
  if (activity === 'thinking') {
    box(5 + reach, -12 - reach, 4, 2, '#eabe94');
    box(8 + reach, -13 - reach, 2, 2, '#f5d6ac');
  } else if (activity === 'editing') {
    box(3 + reach, -7, 8, 3, '#563f33');
    box(4 + reach, -8, 5, 2, '#e4b078');
    box(6 + reach, -10, 2, 2, '#9babb2');
    if (stroke >= 3 && stroke <= 6) {
      box(10 + stroke, -8 + stroke, 2, 1, '#ffda91');
      box(12 + stroke, -5 + stroke, 1, 2, '#deb47c');
      box(11 + stroke, -2 + stroke, 2, 1, '#f4c783');
    }
  } else if (activity === 'reading') {
    box(-5,-9,12,7,'#624431'); box(-4,-10,5,6,'#f5e5bf');
    box(1,-9,5,6,'#e9cea1'); box(1,-9,1,6,'#ac8358');
    box(-3,-8,3,1,'#ac9675'); box(3,-7,2,1,'#ac9675');
  } else if (activity === 'searching') {
    box(-4+reach*2,-15,4,2,'#e9bc91'); box(-1+reach*2,-16,2,1,'#f8d9af');
  }
  ctx.restore();
}

// Moving parts of the ship, drawn on the same 8-pixels-a-tile grid as the hull.
const T = 8;
const [, chartX, chartY] = FITTINGS.find(([kind]) => kind === 'chart');
const helm = ZONES.find((z) => z.id === 'helm').rect;
const WATER_Y = Math.round(WATERLINE * T);
const glints = [[10, 4], [30, 18], [436, 6], [440, 28], [16, 40], [426, 46]];

export function drawDeckDetails(ctx, t, chartTime, bellAt) {
  ctx.save();
  ctx.scale(4,4);
  const box = (x,y,w,h,color) => { ctx.fillStyle=color; ctx.fillRect(x,y,w,h); };
  // The black pennant at the main masthead streams out in each gust.
  const gust = Math.min(1, Math.max(0, (t % 7 - 3) / 1.6));
  const fx = MAST[0] * T + 6, fy = MAST[1] * T + 2;
  for (let i=0; i<19; i++) {
    const flutter = Math.round(Math.sin(gust*Math.PI*2-i/5) * Math.sin(gust*Math.PI) * i/9);
    box(fx+i,fy+Math.floor(i/7)+flutter,1,9-Math.floor(i/6),'#242b35');
  }
  box(fx+4,fy+2,5,4,'#efe5cd'); box(fx+5,fy+6,3,2,'#efe5cd');
  box(fx+5,fy+3,1,1,'#242b35'); box(fx+7,fy+3,1,1,'#242b35');
  for (const [x,y] of glints) {
    const dx=Math.round(gust*7);
    box(x+dx,WATER_Y+y,5,1,'#4a8ea0'); box(x+dx+5,WATER_Y+y-1,3,1,'#6aaab6');
  }

  // A pin travels the plotted course while the crew think.
  const step = Math.floor(chartTime / 1.6) % 16;
  const n = 5 * Math.min(step, 16-step);
  const top = (chartY + 1) * T - 21;
  const mx = chartX*T+10+n, my = top+6+Math.round(2*Math.sin(n/6));
  box(mx-2,my,5,1,'#663c35'); box(mx-1,my,3,1,'#be5948');
  box(mx,my-5,1,5,'#58412f'); box(mx+1,my-5,3,3,'#fff0c8');

  const elapsed = t-bellAt;
  const swing = elapsed < 0.85 ? Math.sin(elapsed/0.85*Math.PI*2)*(1-elapsed/0.85) : 0;
  // The watch bell hangs from the wheelhouse ceiling.
  const bx = (helm[0] + helm[2] - 1) * T + 2, by = helm[1] * T + 2;
  box(bx-3,by-1,8,2,'#583c31'); box(bx,by,2,4,'#644332');
  ctx.translate(bx+1,by+4); ctx.rotate(swing * 0.55);
  box(-1,0,2,2,'#715038'); box(-2,2,4,3,'#d8a34e');
  box(-3,5,6,2,'#f1c777'); box(-1,7,2,1,'#815a36');
  ctx.restore();
}
