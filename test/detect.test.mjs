import test from 'node:test';
import assert from 'node:assert/strict';
import { createStopDetector } from '../src/detect.mjs';

const feed = (speeds) => { const push = createStopDetector(); return speeds.map((v, i) => push(i * 1000, v)).filter(Boolean); };

test('reports a hard stop once', () => assert.deepEqual(feed([80, 80, 60, 30, 5, 0, 0, 0]), ['hard']));
test('reports a gentle stop after ten seconds', () =>
  assert.deepEqual(feed([60, 50, 42, 34, 26, 20, 14, 10, ...Array(12).fill(0)]), ['stopped']));
test('ignores slowing down, and a phone that was never moving', () => {
  assert.deepEqual(feed([80, 60, 40, 25, 22, 40, 60]), []);
  assert.deepEqual(feed(Array(30).fill(0)), []);
});
test('can report again after driving on', () => assert.deepEqual(feed([80, 40, 5, 0, 30, 80, 40, 5]), ['hard', 'hard']));
