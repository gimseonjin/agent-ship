import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, ROWS, ZONES, FURNITURE, DOOR, SEATS, buildBlocked } from '../client/office-map.js';

const blocked = buildBlocked();

function reachable(from) {
  const seen = new Set([from.join()]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const [x, y] = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = [x + dx, y + dy];
      if (n[0] < 0 || n[1] < 0 || n[0] >= COLS || n[1] >= ROWS || blocked[n[1]][n[0]] || seen.has(n.join())) continue;
      seen.add(n.join());
      queue.push(n);
    }
  }
  return seen;
}

test('map: furniture stays inside the map', () => {
  for (const [type, x, y, w, h] of FURNITURE) {
    assert.ok(x >= 0 && y >= 0 && x + w <= COLS && y + h <= ROWS, `${type} at ${x},${y} is outside the map`);
  }
});

test('map: every spot is free, inside its zone, and reachable from the door', () => {
  const fromDoor = reachable(DOOR);
  const taken = new Set();
  for (const z of ZONES) {
    const [zx, zy, zw, zh] = z.rect;
    for (const [x, y] of z.spots) {
      const where = `${z.id} spot ${x},${y}`;
      assert.ok(x >= zx && x < zx + zw && y >= zy && y < zy + zh, `${where} is outside the zone`);
      assert.ok(!blocked[y][x], `${where} is blocked`);
      assert.ok(fromDoor.has(`${x},${y}`), `${where} cannot be reached from the door`);
      assert.ok(!taken.has(`${x},${y}`), `${where} is used twice`);
      taken.add(`${x},${y}`);
    }
  }
});

test('map: every activity has a zone with spots', () => {
  for (const a of ['thinking', 'talking', 'reading', 'editing', 'searching', 'running', 'mcp', 'subagent', 'waiting', 'idle']) {
    const z = ZONES.find((zone) => zone.activities.includes(a));
    assert.ok(z && z.spots.length >= 5, `no roomy zone for ${a}`);
  }
});

// Measured on real logs: thinking is the most common activity; 95% of the time
// at most 15 agents (subagents included) think at once. Rare peaks stand anywhere
// free in the room.
test('map: the Think Tank has room for the crowd', () => {
  const spots = (id) => ZONES.find((z) => z.id === id).spots.length;
  assert.ok(spots('think') >= 20, `think tank has ${spots('think')} spots`);
  for (const z of ZONES) assert.ok(spots('think') >= z.spots.length, `${z.id} has more spots than the think tank`);
});

test('map: seats sit on a spot so characters use them', () => {
  const spots = new Set(ZONES.flatMap((z) => z.spots.map(([x, y]) => `${x},${y}`)));
  for (const [type, x, y, w] of FURNITURE.filter(([t]) => SEATS.has(t))) {
    const used = Array.from({ length: w }, (_, i) => `${x + i},${y}`).some((k) => spots.has(k));
    assert.ok(used, `${type} at ${x},${y} has no spot`);
  }
});

test('ship: every sea tile blocks walking and the boarding point is on deck', async () => {
  const { onDeck } = await import('../client/office-map.js');
  assert.equal(blocked[DOOR[1]][DOOR[0]], false);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (!onDeck(x, y)) assert.equal(blocked[y][x], true);
  }
  const fromDoor = reachable(DOOR);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (!blocked[y][x]) assert.ok(fromDoor.has([x, y].join()), `unreachable deck ${x},${y}`);
  }
});

test('ship: a waiting sailor goes to the helm and an idle sailor goes to the hammocks', () => {
  assert.equal(ZONES.find(z => z.activities.includes('waiting')).id, 'helm');
  assert.equal(ZONES.find(z => z.activities.includes('idle')).id, 'bunks');
});

test('the strategy table and partitions block walking, and doorways stay open', () => {
  assert.equal(blocked[16][19], true);
  for (const [x,y] of [[14,13],[14,19],[15,10],[20,5],[17,21]]) assert.equal(blocked[y][x], true);
  for (const [x,y] of [[10,13],[19,13],[28,19],[15,11],[20,6],[17,22]]) assert.equal(blocked[y][x], false);
});

test('map: routeTo walks to open floor, or beside furniture', async () => {
  const { routeTo, FITTINGS } = await import('../client/office-map.js');
  const near = (p, [x, y, w, h]) => Math.max(x - p[0], 0, p[0] - x - w + 1) + Math.max(y - p[1], 0, p[1] - y - h + 1);
  const floor = routeTo(blocked, DOOR, [19, 16]);
  if (!blocked[16][19]) assert.deepEqual(floor.at(-1), [19, 16]);
  for (const [type, x, y, w, h] of [...FURNITURE, ...FITTINGS]) {
    if (SEATS.has(type)) continue;
    const route = routeTo(blocked, DOOR, [x, y, w, h]);
    assert.ok(route?.length, `${type} at ${x},${y} cannot be reached`);
    assert.equal(near(route.at(-1), [x, y, w, h]), 1, `${type}: route does not end beside it`);
    for (const [tx, ty] of route) assert.equal(blocked[ty][tx], false);
  }
  assert.equal(routeTo(blocked, DOOR, [0, 0]), null);
});
