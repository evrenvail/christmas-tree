import test from 'node:test';
import assert from 'node:assert/strict';
import { rubberBand, dragPos, releaseTarget } from '../src/ui/Gallery.js';

test('rubber band: starts near 0.2x and keeps getting stiffer', () => {
  assert.ok(rubberBand(0.1) / 0.1 < 0.22);
  assert.ok(rubberBand(2) / 2 < rubberBand(1) / 1);
  assert.ok(rubberBand(50) < 0.36);
});

test('dragPos: free inside the list, damped past either end', () => {
  assert.equal(dragPos(1.4, 5), 1.4);
  assert.ok(dragPos(-1, 5) > -0.2 && dragPos(-1, 5) < 0);
  assert.ok(dragPos(5, 5) > 4 && dragPos(5, 5) < 4.2);
});

test('releaseTarget: 30% threshold, flick, and clamping at the ends', () => {
  assert.equal(releaseTarget(2, 2.2, 0, 5), 2);      // 不够 30%，弹回
  assert.equal(releaseTarget(2, 2.35, 0, 5), 3);     // 过了 30%
  assert.equal(releaseTarget(2, 2.05, 0.0013, 5), 3); // 距离短但甩得快
  assert.equal(releaseTarget(2, 1.6, 0, 5), 1);
  assert.equal(releaseTarget(0, -0.1, -0.005, 5), 0);
  assert.equal(releaseTarget(4, 4.15, 0.005, 5), 4);
  assert.equal(releaseTarget(2, 2.6, 0.01, 30), 9);  // 快速一甩带惯性，滑过多张
  assert.equal(releaseTarget(10, 9.5, -0.01, 30), 4);
  assert.equal(releaseTarget(2, 2.6, 0.5, 30), 29);  // 再快也不会越过末尾
});
