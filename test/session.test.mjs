import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoad } from '../src/road.mjs';
import { createSession } from '../src/session.mjs';
import { memoryStore } from '../src/store-memory.mjs';

const road = createRoad(JSON.parse(readFileSync(new URL('../src/yamuna-expressway.json', import.meta.url))));
function setup() {
  let clock = 5_000_000;
  const inbox = {};
  const stores = new Map();
  const onMessage = createSession({
    road, now: () => clock, operatorKey: 'k'.repeat(24),
    send: async (c, m) => { (inbox[c] ??= []).push(m); },
    storeFor: (room) => stores.get(room) ?? stores.set(room, memoryStore()).get(room),
  });
  const say = (conn, m) => onMessage(conn, JSON.stringify(m));
  const at = (id, m, speed, extra) => ({ trip: `trip-${id}-0000`, speed, ...road.at(m, 'noida'), ...extra });
  return { say, at, last: (c) => inbox[c]?.at(-1), inbox, wait: (s) => { clock += s * 1000; } };
}

test('a toll booth screen shows what is reported before the next plaza', async () => {
  const t = setup();
  const board = { type: 'board', plaza: 'agra', to: 'noida' };
  await t.say('screen', board);
  assert.deepEqual(t.last('screen').incidents, []);
  await t.say('a', { type: 'check-in', ...t.at('a', 120_050, 80) });
  await t.say('b', { type: 'check-in', ...t.at('b', 120_100, 80) });
  await t.say('a', { type: 'stopped', ...t.at('a', 120_000, 0) });
  await t.say('b', { type: 'stopped', ...t.at('b', 120_020, 0) });
  t.wait(125);
  await t.say('screen', board);
  const [seen] = t.last('screen').incidents;
  assert.deepEqual([seen.level, seen.reports, seen.minutes], ['crash', 2, 2]);
  assert.ok(Math.abs(seen.distance - 30_080) < 5, String(seen.distance));
  // The other side of the road, and the plaza beyond the crash, show nothing.
  await t.say('screen', { ...board, to: 'agra' });
  assert.deepEqual(t.last('screen').incidents, []);
  await t.say('screen', { ...board, plaza: 'mathura' });
  assert.deepEqual(t.last('screen').incidents, []);
});
test('a toll queue does not raise a warning', async () => {
  const t = setup();
  await t.say('a', { type: 'check-in', ...t.at('a', 95_300, 60) });
  await t.say('a', { type: 'stopped', ...t.at('a', 95_100, 0) });
  assert.deepEqual([t.last('a').type, t.last('a').reason], ['not-counted', 'toll-plaza']);
});
test('demo rooms are separate from real traffic, and bad requests get no answer', async () => {
  const t = setup();
  const demo = { room: 'demo-pr123456' };
  await t.say('a', { type: 'check-in', ...t.at('a', 120_050, 80, demo) });
  await t.say('a', { type: 'stopped', ...t.at('a', 120_000, 0, demo) });
  await t.say('real', { type: 'board', plaza: 'agra', to: 'noida' });
  await t.say('demo', { type: 'board', plaza: 'agra', to: 'noida', ...demo });
  assert.equal(t.last('real').incidents.length, 0);
  assert.equal(t.last('demo').incidents.length, 1);
  await t.say('x', { type: 'board', plaza: 'nowhere', to: 'noida' });
  await t.say('x', { type: 'board', plaza: 'agra', to: 'mars' });
  await t.say('x', { type: 'board', plaza: 'agra', to: 'noida', room: 'live' });
  assert.equal(t.inbox.x, undefined);
  await t.say('x', { type: 'list', key: 'wrong' });
  assert.equal(t.last('x').type, 'refused');
});
