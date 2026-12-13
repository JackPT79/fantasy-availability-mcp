import test from 'node:test';
import assert from 'node:assert/strict';
import { Actor } from 'apify';
import { chargeLookup } from '../src/billing.js';
import { createTrial } from '../src/trial.js';

function memStore(initial = {}) {
  const data = { ...initial };
  const calls = { get: 0, set: 0 };
  return {
    data, calls,
    async getValue(k) { calls.get++; await new Promise((r) => setTimeout(r, 1)); return data[k] ?? null; },
    async setValue(k, v) { calls.set++; await new Promise((r) => setTimeout(r, 1)); data[k] = v; },
  };
}
const ppe = (t) => {
  t.mock.method(Actor, 'getChargingManager', () => ({ getPricingInfo: () => ({ isPayPerEvent: true }) }));
  return t.mock.method(Actor, 'charge', async () => ({ chargedCount: 1, eventChargeLimitReached: false }));
};
const run = async (trial, statuses) => { for (const status of statuses) await chargeLookup({ status }, trial); };

test('trial: under 25 resolved lookups are free and counted per userId key', async (t) => {
  const charge = ppe(t);
  const store = memStore();
  const trial = createTrial({ userId: 'u1', store });
  await run(trial, Array(10).fill('ACTIVE'));
  assert.equal(charge.mock.callCount(), 0);
  assert.equal(store.data['trial-u1'].used, 10);
});

test('trial: batch crossing the boundary is partially free (22 used + 5 -> 3 free, 2 charged)', async (t) => {
  const charge = ppe(t);
  const store = memStore({ 'trial-u1': { used: 22 } });
  const trial = createTrial({ userId: 'u1', store });
  await Promise.all(Array(5).fill('QUESTIONABLE').map((status) => chargeLookup({ status }, trial)));
  assert.equal(charge.mock.callCount(), 2);
  assert.equal(store.data['trial-u1'].used, 25);
});

test('trial: after 25 every resolved lookup is charged', async (t) => {
  const charge = ppe(t);
  const store = memStore({ 'trial-u1': { used: 25 } });
  const trial = createTrial({ userId: 'u1', store });
  await run(trial, ['ACTIVE', 'OUT', 'ACTIVE']);
  assert.equal(charge.mock.callCount(), 3);
  assert.equal(store.data['trial-u1'].used, 25);
  assert.equal(store.calls.set, 0);
});

test('trial: UNKNOWN never consumes the trial', async (t) => {
  const charge = ppe(t);
  const store = memStore();
  const trial = createTrial({ userId: 'u1', store });
  await run(trial, Array(30).fill('UNKNOWN'));
  assert.equal(charge.mock.callCount(), 0);
  assert.equal(store.calls.get + store.calls.set, 0);
  await run(trial, ['ACTIVE']);
  assert.equal(store.data['trial-u1'].used, 1);
});

test('trial: missing userId means no trial, resolved lookups charge normally', async (t) => {
  const charge = ppe(t);
  const store = memStore();
  const trial = createTrial({ userId: null, store });
  assert.equal(trial.enabled, false);
  await run(trial, ['ACTIVE', 'ACTIVE']);
  assert.equal(charge.mock.callCount(), 2);
  assert.equal(store.calls.get + store.calls.set, 0);
});

test('trial: users are counted separately, and a store failure charges normally', async (t) => {
  const charge = ppe(t);
  const store = memStore({ 'trial-a': { used: 25 } });
  await run(createTrial({ userId: 'a', store }), ['ACTIVE']);
  await run(createTrial({ userId: 'b', store }), ['ACTIVE']);
  assert.equal(charge.mock.callCount(), 1);
  assert.equal(store.data['trial-b'].used, 1);
  const broken = { getValue: async () => { throw new Error('kv down'); }, setValue: async () => {} };
  await run(createTrial({ userId: 'c', store: broken, log: { warning() {} } }), ['ACTIVE']);
  assert.equal(charge.mock.callCount(), 2);
});

test('trial: concurrent claims never hand out more than the limit', async () => {
  const store = memStore({ 'trial-u1': { used: 20 } });
  const trial = createTrial({ userId: 'u1', store });
  const got = await Promise.all(Array(12).fill(0).map(() => trial.takeFree()));
  assert.equal(got.filter(Boolean).length, 5);
  assert.equal(store.data['trial-u1'].used, 25);
  assert.equal(store.calls.get, 1);
});
