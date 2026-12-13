import test from 'node:test';
import assert from 'node:assert/strict';
import { Actor } from 'apify';
import { chargeLookup } from '../src/billing.js';

const free = { deliver: true, limitReached: false };

test('UNKNOWN lookups are free and never touch the charging API', async (t) => {
  const charge = t.mock.method(Actor, 'charge', async () => { throw new Error('should not charge'); });
  assert.deepEqual(await chargeLookup({ status: 'UNKNOWN' }), free);
  assert.equal(charge.mock.callCount(), 0);
});

test('local runs without pay-per-event pricing deliver without charging', async (t) => {
  t.mock.method(Actor, 'getChargingManager', () => ({ getPricingInfo: () => ({ isPayPerEvent: false }) }));
  const charge = t.mock.method(Actor, 'charge', async () => { throw new Error('should not charge'); });
  assert.deepEqual(await chargeLookup({ status: 'ACTIVE' }), free);
  assert.equal(charge.mock.callCount(), 0);
});

test('pay-per-event: resolved lookup charges one player-lookup; refused charge withholds the result', async (t) => {
  t.mock.method(Actor, 'getChargingManager', () => ({ getPricingInfo: () => ({ isPayPerEvent: true }) }));
  const charge = t.mock.method(Actor, 'charge', async () => ({ chargedCount: 1, eventChargeLimitReached: false }));
  assert.deepEqual(await chargeLookup({ status: 'OUT' }), free);
  assert.deepEqual(charge.mock.calls[0].arguments[0], { eventName: 'player-lookup' });
  charge.mock.mockImplementation(async () => ({ chargedCount: 0, eventChargeLimitReached: true }));
  assert.deepEqual(await chargeLookup({ status: 'OUT' }), { deliver: false, limitReached: true });
});

test('a charge API error never breaks the lookup', async (t) => {
  t.mock.method(Actor, 'getChargingManager', () => ({ getPricingInfo: () => ({ isPayPerEvent: true }) }));
  t.mock.method(Actor, 'charge', async () => { throw new Error('api down'); });
  assert.deepEqual(await chargeLookup({ status: 'ACTIVE' }), free);
});
