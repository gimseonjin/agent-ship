import { BULKHEADS, FITTINGS, TILE } from './office-map.js';

// Work on a four-world-pixel grid, matching the chart and woodwork.
const unit = TILE / 4;
const [, chartX, chartY, chartW] = FITTINGS.find(([kind]) => kind === 'chart');
const lamps = [[(chartX + chartW) * unit - 4, chartY * unit + 4]];
for (const wall of BULKHEADS) {
  if (wall.y === undefined) continue;
  for (const door of wall.doors) {
    if (!wall.doors.includes(door - 1)) lamps.push([door * unit - 3, wall.y * unit + 3]);
  }
}
const water = [[12, 73], [294, 128], [59, 34], [263, 25], [39, 181], [281, 188]];

export function drawDeckLight(ctx, scene, t) {
  if (!scene) return;
  ctx.save();
  ctx.scale(4, 4);
  const dot = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const sunny = ['맑음', '대체로 맑음', '구름 조금'].includes(scene.sky);
  for (const [x, y] of lamps) {
    if (scene.night) {
      dot(x-3,y-2,7,5,'rgba(255,191,91,.09)');
      dot(x-2,y-3,5,7,'rgba(255,191,91,.08)');
    }
    dot(x-1,y-2,3,1,'#5a4338');
    dot(x-1,y-1,3,3,'#805d3e');
    dot(x,y-1,1,2,scene.night ? '#ffda88' : '#bfa788');
    dot(x-1,y+2,3,1,'#634a3c');
    if (!scene.night && sunny) {
      dot(x+2,y+3,3,1,'rgba(57,42,40,.22)');
      dot(x+4,y+4,2,1,'rgba(57,42,40,.14)');
    }
  }

  for (const [i, [x, y]] of water.entries()) {
    const phase = Math.floor(t * 1.5 + i) % 6;
    const drift = Math.round(Math.sin(t / 7 + i) * 3);
    if (sunny && !scene.night && phase < 3) {
      dot(x,y,5,1,'#659099');
      if (phase === 1) dot(x+2,y-1,1,3,'#9ab6ac');
    } else if (['흐림', '구름 조금', '안개'].includes(scene.sky)) {
      const haze = scene.sky === '안개';
      const shade = haze ? 'rgba(202,220,220,.18)' : 'rgba(16,40,57,.22)';
      dot(x+drift,y,haze ? 11 : 8,1,shade);
      dot(x+drift+3,y-1,6,1,shade);
    } else if (['비','이슬비','뇌우'].includes(scene.sky) && phase < 3) {
      dot(x-phase,y,1+phase*2,1,'#67929a');
      if (phase === 1) dot(x,y-2,1,1,'#89aab0');
    } else if (scene.sky === '눈' && phase < 3) {
      dot(x,y,2,1,'#c5d7da');
    }
  }
  ctx.restore();
}
