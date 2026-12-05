import test from 'node:test';
import assert from 'node:assert/strict';
import { Office, createCaptain } from '../client/office.js';
import { atWork, hatBand, drawDeckDetails, drawHandwork } from '../client/deck-details.js';

function crew() {
  return Object.assign(Object.create(Office.prototype), {
    captain:createCaptain(), chars:new Map(), spotOwner:new Map(), t:0, chartTime:0, bellAt:-Infinity,
    sprites:{manifest:{character:{list:[{family:'codex'}]}}},
  });
}
const session = activity => ({id:'codex:mate', source:'codex', activity});

test('the bell rings on entry, stays quiet during replay and can ring on the next turn', () => {
  const office = crew();
  office.update([session('waiting')]);
  assert.equal(office.bellAt,-Infinity);
  office.update([session('thinking')]);
  office.t=12; office.update([session('waiting')]);
  assert.equal(office.bellAt,12);
  office.t=14; office.update([session('waiting')]);
  assert.equal(office.bellAt,12);
  office.update([session('editing')]); office.t=16; office.update([session('waiting')]);
  assert.equal(office.bellAt,16);
});

test('chart advances after arrival and stops during result review or departure', () => {
  const office=crew();
  office.update([session('thinking')]);
  const c=office.chars.get('codex:mate');
  assert.equal(atWork(c),false);
  for(let i=0;i<1800;i++) office.step(1/60);
  assert.ok(office.chartTime>0);
  const progress=office.chartTime;
  office.update([{...session('thinking'),stay:true}]); office.step(1/60);
  office.update([]); office.step(1/60);
  assert.equal(office.chartTime,progress);
});

function drawing(draw) {
  const ops=[];
  const ctx=Object.fromEntries(['fillRect','scale','translate','save','restore','rotate'].map(name=>[name,(...args)=>ops.push([name,...args])]));
  draw(ctx);
  return ops;
}

test('shelf search, open book, plane shavings and gust have distinct drawing frames', () => {
  const work=(activity,t)=>drawing(ctx=>drawHandwork(ctx,activity,0,0,1,t));
  assert.notDeepEqual(work('reading',0),work('searching',0));
  assert.notDeepEqual(work('searching',0),work('searching',0.75));
  assert.ok(work('editing',1).length>work('editing',0).length);
  const deck=(t,chartTime,bellAt)=>drawing(ctx=>drawDeckDetails(ctx,t,chartTime,bellAt));
  assert.notDeepEqual(deck(3.6,0,-Infinity),deck(1,0,-Infinity));
  assert.notDeepEqual(deck(1,0,-Infinity),deck(1,1.7,-Infinity));
  assert.notDeepEqual(deck(1,0,0.8),deck(1,0,-Infinity));
  assert.deepEqual(deck(2,0,0.8),deck(2,0,-Infinity));
  assert.deepEqual(hatBand(19,1),hatBand(19,1));
  assert.notDeepEqual(hatBand(20,1),hatBand(19,1));
});

test('crowded wheelhouse names stay within the viewport and clear crew and bubbles', async () => {
  const { placeName } = await import('../client/office.js');
  const feet = [{ x: 158, y: 150 }, { x: 233, y: 161 }, { x: 151, y: 252 }];
  const occupied = feet.map(s => ({ x: s.x - 20, y: s.y - 99, w: 40, h: 100 }));
  for (const s of feet) {
    const p = placeName(s, 155, 23, { w: 373, h: 306 }, occupied);
    assert.ok(p && p.x >= 0 && p.x + p.w <= 373 && p.y + p.h <= 306);
    assert.ok(occupied.every(r => p.x >= r.x+r.w || p.x+p.w <= r.x || p.y >= r.y+r.h || p.y+p.h <= r.y));
    occupied.push(p);
  }
});

test('crew roles survive activity changes and reconnects for both sources', () => {
  for (const source of ['codex', 'claude-code']) {
    const office = crew();
    const agents = Array.from({length: 30}, (_, i) => ({ id: source + i, source, activity: 'reading' }));
    office.update(agents);
    const roles = agents.map(a => office.chars.get(a.id).role.name);
    assert.equal(new Set(roles).size, 5);
    office.update(agents.map(a => ({...a, activity: 'waiting'})));
    const restarted = crew();
    restarted.update([...agents].reverse());
    for (const [i,a] of agents.entries()) {
      assert.equal(office.chars.get(a.id).role.name, roles[i]);
      assert.equal(restarted.chars.get(a.id).role.name, roles[i]);
    }
  }
});
