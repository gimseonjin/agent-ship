import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthGrid, eventsOn, timeLabel } from '../client/calendar.js';

const at = (y, m, d, h = 0, min = 0) => new Date(y, m, d, h, min).getTime();

test('calendar: six Sunday-first weeks cover the month', () => {
  const days = monthGrid(2026, 11);
  assert.equal(days.length, 42);
  assert.equal(days[0].getDay(), 0);
  assert.deepEqual([days[0].getMonth(), days[0].getDate()], [10, 29]);
  assert.ok(days.some((d) => d.getMonth() === 11 && d.getDate() === 31));
});

test('calendar: events land on the days they touch, all-day first', () => {
  const day = new Date(2026, 11, 7);
  const events = [
    { title: '점심', start: at(2026, 11, 7, 12), end: at(2026, 11, 7, 13), allDay: false },
    { title: '휴가', start: at(2026, 11, 7), end: at(2026, 11, 8), allDay: true },
    { title: '야간 당직', start: at(2026, 11, 6, 22), end: at(2026, 11, 7, 2), allDay: false },
    { title: '내일', start: at(2026, 11, 8), end: at(2026, 11, 9), allDay: true },
    { title: '알림', start: at(2026, 11, 7, 9), end: at(2026, 11, 7, 9), allDay: false },
  ];
  assert.deepEqual(eventsOn(events, day).map((e) => e.title), ['휴가', '야간 당직', '알림', '점심']);
  assert.deepEqual(eventsOn(events, new Date(2026, 11, 8)).map((e) => e.title), ['내일']);
});

test('calendar: time labels mark all-day and overnight events', () => {
  const day = new Date(2026, 11, 7);
  assert.equal(timeLabel({ allDay: true, start: at(2026, 11, 7), end: at(2026, 11, 8) }, day), '하루 종일');
  assert.match(timeLabel({ allDay: false, start: at(2026, 11, 6, 22), end: at(2026, 11, 7, 2) }, day), /^… – /);
  assert.match(timeLabel({ allDay: false, start: at(2026, 11, 7, 23), end: at(2026, 11, 8, 1) }, day), / – …$/);
});
