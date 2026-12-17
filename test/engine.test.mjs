import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoad } from '../src/road.mjs';
import { createEngine } from '../src/engine.mjs';
import { memoryStore } from '../src/store-memory.mjs';

const road = createRoad(JSON.parse(readFileSync(new URL('../src/yamuna-expressway.json', import.meta.url))));
function setup() {
  let clock = 1_000_000;
  const inbox = {};
  const store = memoryStore();
  const engine = createEngine({ road, store, now: () => clock, send: async (c, m) => { (inbox[c] ??= []).push(m); } });
  const msg = (id, m, speed, dir = 'noida') => ({ trip: `trip-${id}-0000`, speed, ...road.at(m, dir) });
  return {
    inbox, store, engine,
    wait: (s) => { clock += s * 1000; },
    drive: (id, m, dir, speed = 80) => engine.checkIn(id, msg(id, m, speed, dir)),
    stop: (id, m, dir) => engine.stopped(id, msg(id, m, 0, dir)),
    last: (id) => inbox[id]?.at(-1),
  };
}

test('warns only vehicles behind, on the same side, within range', async () => {
  const t = setup(); // "noida" side drives towards smaller numbers
  await t.drive('lead', 50_000);
  await t.drive('behind', 51_500);
  await t.drive('passed', 49_000);
  await t.drive('far', 54_000);
  await t.drive('opposite', 48_500, 'agra');
  const r = await t.stop('lead', 49_950);
  assert.equal(r.warned, 1);
  assert.equal(t.last('behind').level, 'slow');
  assert.ok(Math.abs(t.last('behind').distance - 1550) < 10);
  for (const id of ['passed', 'far', 'opposite']) assert.equal(t.last(id).type, 'nothing-known');
});
test('one vehicle reporting twice is still one report; a second vehicle makes it a crash', async () => {
  const t = setup();
  await t.drive('a1', 50_000); await t.drive('b1', 50_100); await t.drive('c1', 52_000);
  await t.stop('a1', 49_950);
  await t.stop('a1', 49_950);
  assert.equal(t.last('c1').level, 'slow');
  await t.stop('b1', 49_980);
  assert.deepEqual([t.last('c1').level, t.last('c1').reports], ['crash', 2]);
});
test('simultaneous reports join one incident', async () => {
  const t = setup();
  const ids = Array.from({ length: 10 }, (_, i) => `v${i}`);
  for (const [i, id] of ids.entries()) await t.drive(id, 50_000 + i * 20);
  await Promise.all(ids.map((id, i) => t.stop(id, 49_950 + i * 10)));
  const { incidents } = await t.store.readIncidents('noida');
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].signals.length, 10);
  assert.ok(Math.abs(incidents[0].m - 50_040) < 3, 'points at the back of the queue');
});
test('vehicles arriving later are warned when they check in', async () => {
  const t = setup();
  await t.drive('a1', 50_000); await t.stop('a1', 49_950);
  t.wait(120);
  await t.drive('late', 52_000);
  assert.equal(t.last('late').type, 'alert');
});
test('a parked or never-seen phone cannot raise a warning', async () => {
  const t = setup();
  assert.equal(await t.stop('ghost', 50_000), undefined);
  assert.equal(t.last('ghost').type, 'not-counted');
  await t.drive('parked', 50_000, 'noida', 0);
  await t.stop('parked', 50_000);
  assert.equal(t.last('parked').type, 'not-counted');
});
test('driving off closes a single stop, but never a crash', async () => {
  const t = setup();
  await t.drive('a1', 50_000); await t.stop('a1', 49_950);
  t.wait(20); await t.drive('a1', 49_900, 'noida', 60); await t.drive('c1', 51_000);
  assert.equal(t.last('c1').type, 'nothing-known');
  await t.drive('b1', 49_950); await t.stop('a1', 49_850); await t.stop('b1', 49_870);
  t.wait(20); await t.drive('a1', 49_700, 'noida', 60); await t.drive('b1', 49_700, 'noida', 60); await t.drive('c1', 50_800);
  assert.equal(t.last('c1').level, 'crash');
  const { incidents } = await t.store.readIncidents('noida');
  assert.equal(await t.engine.clear(incidents[0].id), true);
  await t.drive('c1', 50_700);
  assert.equal(t.last('c1').type, 'nothing-known');
});
test('old positions are not warned about', async () => {
  const t = setup();
  await t.drive('stale', 51_000);
  t.wait(30);
  await t.drive('a1', 50_000);
  assert.equal((await t.stop('a1', 49_950)).warned, 0);
});
test('bad input is refused', async () => {
  const t = setup();
  await t.engine.checkIn('x', { trip: 'short', speed: 10 });
  await t.engine.checkIn('y', { trip: 'trip-long-enough', speed: 'fast', ...road.at(1000, 'agra') });
  assert.deepEqual([t.last('x').type, t.last('y').type], ['off-road', 'off-road']);
});
