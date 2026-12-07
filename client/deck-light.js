import { ZONES, HOLD, WATERLINE } from './office-map.js';

// Work on the same 8-pixels-a-tile grid as the hull: a lantern hangs in each room.
const unit = 8;
const lamps = [...ZONES, HOLD].map(({ rect: [x, y, w] }) => [Math.round((x + w / 2) * unit), y * unit + 4]);
const WATER_Y = Math.round(WATERLINE * unit);
const water = [[12, 6], [34, 22], [430, 10], [446, 30], [20, 44], [424, 40]];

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
      dot(x-6,y-2,13,9,'rgba(255,191,91,.08)');
      dot(x-4,y-4,9,13,'rgba(255,191,91,.07)');
    }
    dot(x,y-4,1,3,'#3e2a1f');
    dot(x-1,y-1,3,1,'#5a4338');
    dot(x-1,y,3,3,'#805d3e');
    dot(x,y,1,2,scene.night ? '#ffda88' : '#bfa788');
    dot(x-1,y+3,3,1,'#634a3c');
  }

  for (const [i, [x, dy]] of water.entries()) {
    const y = WATER_Y + dy;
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
