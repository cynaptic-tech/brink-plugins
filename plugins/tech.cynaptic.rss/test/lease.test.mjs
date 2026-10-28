/**
 * Tests for the leases that keep two tabs from fetching one feed at once (lease.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEASE_TIME, heldByOther, releaseLease, takeLease } from '../lease.js';
import { fakeClock, memoryArea } from './support/fakes.mjs';

const start = Date.parse('2026-10-27T12:00:00Z');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms / 10));

test('a free lease is taken, and another tab can\'t take it', async () => {
  const local = memoryArea();
  const clock = fakeClock(start);
  assert.equal(await takeLease(local, 'lease/f', 'tab-a', { now: clock.now, sleep }), true);
  assert.equal(await takeLease(local, 'lease/f', 'tab-b', { now: clock.now, sleep }), false);
  assert.equal(await takeLease(local, 'lease/f', 'tab-a', { now: clock.now, sleep }), true, 'its own tab can renew it');
});

test('a released lease is free; only its tab releases it', async () => {
  const local = memoryArea();
  const clock = fakeClock(start);
  await takeLease(local, 'lease/f', 'tab-a', { now: clock.now, sleep });
  await releaseLease(local, 'lease/f', 'tab-b');
  assert.ok(local.map.has('lease/f'));
  await releaseLease(local, 'lease/f', 'tab-a');
  assert.ok(!local.map.has('lease/f'));
  assert.equal(await takeLease(local, 'lease/f', 'tab-b', { now: clock.now, sleep }), true);
});

test('a lease left by a closed tab runs out', async () => {
  const local = memoryArea();
  const clock = fakeClock(start);
  await takeLease(local, 'lease/f', 'tab-a', { now: clock.now, sleep });
  clock.advance(LEASE_TIME + 1);
  assert.equal(await takeLease(local, 'lease/f', 'tab-b', { now: clock.now, sleep }), true);
});

test('two tabs racing for a lease: one gets it', async () => {
  const local = memoryArea();
  const clock = fakeClock(start);
  const results = await Promise.all(['tab-a', 'tab-b', 'tab-c'].map((tab) => takeLease(local, 'lease/f', tab, { now: clock.now, sleep })));
  assert.equal(results.filter(Boolean).length, 1);
});

test('who holds a lease', () => {
  assert.equal(heldByOther(null, 'a', start), false);
  assert.equal(heldByOther({ tab: 'a', until: start + 1 }, 'a', start), false);
  assert.equal(heldByOther({ tab: 'b', until: start + 1 }, 'a', start), true);
  assert.equal(heldByOther({ tab: 'b', until: start }, 'a', start), false);
});
