import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoad } from '../src/road.mjs';

const road = createRoad(JSON.parse(readFileSync(new URL('../src/yamuna-expressway.json', import.meta.url))));

test('the expressway is about 165 km long', () => assert.ok(Math.abs(road.length - 165_000) < 2000, String(road.length)));
test('positions survive a round trip on both sides of the road', () => {
  for (const dir of road.directions) {
    for (let m = 500; m < road.length; m += 3777) {
      const s = road.snap(road.at(m, dir));
      assert.equal(s.dir, dir);
      assert.ok(Math.abs(s.m - m) < 3, `${m} became ${s.m}`);
    }
  }
});
test('rejects places off the road, crossing it, or without a heading', () => {
  const p = road.at(80_000, 'agra');
  assert.equal(road.snap({ ...p, lat: p.lat + 0.01 }), null);
  assert.equal(road.snap({ ...p, heading: p.heading + 90 }), null);
  assert.equal(road.snap({ ...p, heading: undefined }), null);
});
test('toll plazas are quiet zones, and screens look as far as the next plaza', () => {
  assert.deepEqual(road.plazas.map((p) => p.id), ['jewar', 'mathura', 'agra']);
  assert.equal(road.isQuiet(94_600), true);
  assert.equal(road.isQuiet(96_000), false);
  assert.equal(road.toNextPlaza('noida', 150_100), 55_200);
  assert.equal(road.toNextPlaza('agra', 150_100), road.length - 150_100);
  assert.equal(road.toNextPlaza('noida', 38_400), 38_400);
});
