import test from 'node:test';
import assert from 'node:assert/strict';
import { knobDragValue } from '../src/lib/knobValue.mjs';
const options = { min: -2, max: 2, step: 0.01, snapStep: 0.05 };
test('sampling drag sticks near clean points on either side, including negative and zero', () => {
  for (const point of [0, 1, 0.05, 0.5, 1.3, 1.45, -0.5]) {
    for (const offset of [-0.009, 0, 0.009]) assert.equal(knobDragValue(point + offset, options), point);
  }
});
test('drag releases between points; fine mode preserves hundredths', () => {
  assert.equal(knobDragValue(1.322, options), 1.32);
  assert.equal(knobDragValue(1.459, { ...options, fine: true }), 1.46);
  assert.equal(knobDragValue(1.459, { ...options, snapStep: 0 }), 1.46);
});
test('ranges and native steps remain enforced', () => {
  assert.equal(knobDragValue(3, options), 2);
  assert.equal(knobDragValue(-3, options), -2);
  assert.equal(knobDragValue(0.948, { ...options, min: 0, max: 1, step: 0.05 }), 0.95);
});
