import assert from 'node:assert/strict';
import test from 'node:test';
import { handContact, handPosition } from '../public/hand-contact.js';

const movement = (from, to, start = 0, duration = 400) => ({ from, to, start, duration, radius: 8 });
const horizontal = movement({ x: 0, y: 50 }, { x: 100, y: 50 });
const vertical = movement({ x: 50, y: 0 }, { x: 50, y: 100 });

test('hands can collide in the middle of reaches to different piles', () => {
  const impact = handContact(horizontal, vertical, 0, 400);
  assert.ok(impact > 150 && impact < 200);
  const a = handPosition(horizontal, impact);
  const b = handPosition(vertical, impact);
  assert.ok(Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - 16) < 1);
});

test('crossing paths and shared destinations do not collide at separate times', () => {
  assert.equal(handContact(horizontal, { ...vertical, start: 175 }, 0, 575), null);
  const samePileLater = movement({ x: 100, y: 0 }, horizontal.to, 401);
  assert.equal(handContact(horizontal, samePileLater, 0, 850), null);
});

test('a hand leaving the collision window cannot hit another inbound hand', () => {
  assert.equal(handContact(horizontal, { ...vertical, start: 200 }, 405, 600), null);
});
