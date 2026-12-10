import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAB_MARGIN,
  FAB_SIZE,
  clampFloatingPosition,
  getDefaultFloatingPosition,
} from './FloatingPositionManager.ts';

test('default floating position sits cleanly inside bottom-right viewport', () => {
  const pos = getDefaultFloatingPosition(1440, 900);
  assert.equal(pos.x, 1440 - FAB_SIZE - FAB_MARGIN);
  assert.equal(pos.y, 900 - FAB_SIZE - FAB_MARGIN);
});

test('clampFloatingPosition prevents button from escaping viewport boundaries', () => {
  const clampedNeg = clampFloatingPosition({ x: -100, y: -50 }, 1200, 800);
  assert.equal(clampedNeg.x, FAB_MARGIN);
  assert.equal(clampedNeg.y, FAB_MARGIN);

  const clampedOver = clampFloatingPosition({ x: 5000, y: 5000 }, 375, 667);
  assert.equal(clampedOver.x, 375 - FAB_SIZE - FAB_MARGIN);
  assert.equal(clampedOver.y, 667 - FAB_SIZE - FAB_MARGIN);
});
