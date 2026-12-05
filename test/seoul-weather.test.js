import test from 'node:test';
import assert from 'node:assert/strict';
import { seoulScene } from '../client/seoul-weather.js';
import { Office } from '../client/office.js';

test('Seoul switches date at midnight and drops stale precipitation', () => {
  const now = Date.parse('2026-12-05T15:05Z');
  const reading = { time: now / 1000, weather_code: 71, temperature_2m: -2, is_day: 0 };
  assert.equal(seoulScene(reading, now).label, '서울 00:05 · 눈 -2°C');
  assert.ok(seoulScene(reading, now).tint);
  assert.equal(seoulScene(reading, now + 3600000).label, '서울 01:05 · 날씨 미수신');
});
test('fit grows with the window and manual zoom survives resizing', () => {
  const office = Object.assign(Object.create(Office.prototype), { canvas: {}, cam: { zoom: 1, x: 0, y: 0 }, view: { w: 1, h: 1 } });
  office.resize(850, 704, 2);
  const small = office.cam.zoom;
  office.resize(1580, 1022, 2);
  assert.ok(office.cam.zoom > small * 1.6);
  office.zoomAt(1.4);
  const manual = office.cam.zoom;
  office.resize(1400, 950, 2);
  assert.equal(office.cam.zoom, manual);
});

test('daylight highlights and night lanterns occupy distinct pixel layers', async () => {
  const { drawDeckLight } = await import('../client/deck-light.js');
  function pixels(night, sky) {
    const marks = [];
    drawDeckLight({ save() {}, restore() {}, scale() {}, fillRect(...rect) { marks.push([this.fillStyle, ...rect]); } }, { night, sky }, 0);
    return marks;
  }
  const night = pixels(true, '흐림');
  const day = pixels(false, '맑음');
  assert.equal(night.filter(([color]) => color === '#ffda88').length, 9);
  assert.ok(day.every(([color]) => color !== '#ffda88'));
  assert.ok(day.some(([color]) => color === '#659099'));
  assert.notDeepEqual(pixels(false, '안개'), pixels(false, '비'));
});
