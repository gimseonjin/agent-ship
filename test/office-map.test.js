import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, ROWS, ZONES, FURNITURE, FITTINGS, DOOR, SEATS, DECKS, SPANS, LADDERS, onDeck, deckFor, routeTo, buildBlocked } from '../client/office-map.js';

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

test('map: furniture and fittings stand on a deck inside the map', () => {
  for (const [type, x, y, w, h] of [...FURNITURE, ...FITTINGS]) {
    assert.ok(x >= 0 && x + w <= COLS && y + h <= ROWS, `${type} at ${x},${y} is outside the map`);
    assert.ok(DECKS.includes(y) && h === 1, `${type} at ${x},${y} does not stand on a deck`);
    for (let i = x; i < x + w; i++) assert.ok(onDeck(i, y), `${type} at ${x},${y} overhangs the deck`);
  }
});

test('map: every spot is free, on its zone\'s deck, and reachable from the door', () => {
  const fromDoor = reachable(DOOR);
  const taken = new Set();
  for (const z of ZONES) {
    const [zx, zy, zw, zh] = z.rect;
    for (const [x, y] of z.spots) {
      const where = `${z.id} spot ${x},${y}`;
      assert.ok(x >= zx && x < zx + zw && y >= zy && y < zy + zh, `${where} is outside the zone`);
      assert.ok(DECKS.includes(y), `${where} is not on a deck`);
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

test('ship: only decks and ladders are walkable, and all of it joins up', () => {
  assert.equal(blocked[DOOR[1]][DOOR[0]], false);
  const fromDoor = reachable(DOOR);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    assert.equal(blocked[y][x], !onDeck(x, y));
    if (!blocked[y][x]) assert.ok(fromDoor.has([x, y].join()), `unreachable deck ${x},${y}`);
  }
  for (const d of DECKS) {
    const [l, r] = SPANS[d];
    assert.equal(blocked[d][l - 1], true);
    assert.equal(blocked[d][r + 1], true);
    assert.equal(blocked[d + 1][l + 1], !LADDERS.some((ladder) => ladder.x === l + 1 && ladder.top === d));
  }
});

test('ship: every pair of neighbouring decks has a ladder that lands on both', () => {
  for (let i = 0; i + 1 < DECKS.length; i++) {
    const ladders = LADDERS.filter((l) => l.top === DECKS[i] && l.bottom === DECKS[i + 1]);
    assert.ok(ladders.length, `no ladder below deck ${DECKS[i]}`);
    for (const l of ladders) {
      assert.ok(onDeck(l.x, l.top) && onDeck(l.x, l.bottom), `ladder at ${l.x} misses a deck`);
    }
  }
});

test('ship: a waiting sailor goes to the helm and an idle sailor goes to the hammocks', () => {
  assert.equal(ZONES.find(z => z.activities.includes('waiting')).id, 'helm');
  assert.equal(ZONES.find(z => z.activities.includes('idle')).id, 'bunks');
});

test('map: a click row maps to the deck whose room or floor it is', () => {
  assert.equal(deckFor(0), DECKS[0]);
  assert.equal(deckFor(DECKS[0] + 1), DECKS[0]);
  assert.equal(deckFor(DECKS[1] - 1), DECKS[1]);
  assert.equal(deckFor(ROWS - 1), DECKS.at(-1));
});

test('map: routeTo climbs ladders to reach every fitting from the door', () => {
  for (const [type, x, y, w, h] of [...FURNITURE, ...FITTINGS]) {
    const route = routeTo(blocked, DOOR, [x, y, w, h]);
    assert.ok(route, `${type} at ${x},${y} cannot be reached`);
    const end = route.at(-1) || DOOR;
    assert.ok(end[1] === y && end[0] >= x && end[0] < x + w, `${type}: route does not end at it`);
    for (const [tx, ty] of route) assert.equal(blocked[ty][tx], false);
  }
  const down = routeTo(blocked, DOOR, [20, DECKS[2]]);
  assert.ok(down.some(([, ty]) => ty > DECKS[0] && ty < DECKS[1]), 'no climb between the top and middle decks');
  assert.equal(routeTo(blocked, DOOR, [0, 0]), null);
});
