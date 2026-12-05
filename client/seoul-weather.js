const endpoint = 'https://api.open-meteo.com/v1/forecast?latitude=37.5665&longitude=126.978&current=temperature_2m,weather_code,is_day&timeformat=unixtime&timezone=Asia%2FSeoul';
const clock = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export async function fetchSeoulWeather() {
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Weather unavailable');
  const { current } = await response.json();
  if (![current?.time, current?.temperature_2m, current?.weather_code].every(Number.isFinite)) throw new Error('Invalid weather');
  return current;
}

export function conditions(code) {
  if (code === 0) return '맑음';
  if (code === 1) return '대체로 맑음';
  if (code === 2) return '구름 조금';
  if (code === 3) return '흐림';
  if ([45, 48].includes(code)) return '안개';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return '눈';
  if ([95, 96, 99].includes(code)) return '뇌우';
  if ([51, 53, 55, 56, 57].includes(code)) return '이슬비';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return '비';
  return '';
}

export function seoulScene(weather, now = Date.now()) {
  const time = clock.format(now);
  const age = now - weather?.time * 1000;
  const fresh = age >= 0 && age < 3600000;
  const sky = fresh ? conditions(weather.weather_code) : '';
  const hour = Number(time.slice(0, 2));
  const night = fresh ? weather.is_day === 0 : hour < 6 || hour >= 18;
  const tint = night ? 'rgba(14,23,63,.24)' : hour < 8 || hour >= 17 ? 'rgba(213,140,74,.12)' : '';
  return { sky, night, tint, label: '서울 ' + time + ' · ' + (sky ? sky + ' ' + weather.temperature_2m + '°C' : '날씨 미수신') };
}

export function drawSky(ctx, scene, t, x, y, w, h) {
  if (!scene) return;
  if (scene.tint) {
    ctx.fillStyle = scene.tint;
    ctx.fillRect(x, y, w, h);
  }
  if (['흐림', '안개', '뇌우'].includes(scene.sky)) {
    ctx.fillStyle = scene.sky === '안개' ? 'rgba(219,231,225,.17)' : 'rgba(88,110,132,.10)';
    ctx.fillRect(x, y, w, h);
  }
  const snow = scene.sky === '눈';
  if (!snow && !['이슬비', '비', '뇌우'].includes(scene.sky)) return;
  ctx.fillStyle = snow ? 'rgba(242,248,249,.78)' : 'rgba(164,207,223,.52)';
  for (let i = 0; i < 72; i++) {
    const px = ((i * 193 + t * (snow ? 6 : 28)) % 997) / 997;
    const py = ((i * 113 + t * (snow ? 20 : 158)) % 797) / 797;
    ctx.fillRect(Math.round(x + px * w), Math.round(y + py * h), 2, snow ? 2 : 6);
  }
}
