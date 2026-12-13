import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLookup, checkLookups, parseActorInput } from '../src/schema.js';

test('actor input: single player normalizes to one lookup with defaults', () => {
  const r = parseActorInput({ player: 'Patrick Mahomes' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.lookups, [{ player: 'Patrick Mahomes', league: 'auto' }]);
  assert.equal(r.concurrency, 5);
});

test('actor input rejects unknown top-level keys', () => {
  const r = parseActorInput({ player: 'x', playr: 'typo' });
  assert.equal(r.ok, false);
  assert.match(r.error, /additional properties/);
});

test('actor input rejects empty input, bad league and bad concurrency', () => {
  assert.equal(parseActorInput({}).ok, false);
  assert.equal(parseActorInput(null).ok, false);
  assert.equal(parseActorInput({ player: 'x', league: 'wnba' }).ok, false);
  assert.equal(parseActorInput({ player: 'x', concurrency: 50 }).ok, false);
});

test('actor input: lookups override the single player and are validated per item', () => {
  const ok = parseActorInput({ player: 'ignored', lookups: [{ player: 'A', league: 'nfl', team: 'KC' }, { player: 'B' }] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.lookups, [{ player: 'A', league: 'nfl', team: 'KC' }, { player: 'B', league: 'auto' }]);
  const bad = parseActorInput({ lookups: [{ player: 'A' }, { league: 'nfl' }] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /lookups\[1\]/);
  assert.equal(parseActorInput({ lookups: [{ player: 'A', extra: 1 }] }).ok, false);
});

test('actor input caps batches at 100', () => {
  const many = (n) => Array.from({ length: n }, () => ({ player: 'A' }));
  assert.equal(parseActorInput({ lookups: many(100) }).ok, true);
  assert.equal(parseActorInput({ lookups: many(101) }).ok, false);
});

test('checkLookup / checkLookups validate shape and limits', () => {
  assert.equal(checkLookup({ player: 'A' }).value.league, 'auto');
  assert.equal(checkLookup({ player: '' }).ok, false);
  assert.equal(checkLookup({}).ok, false);
  assert.equal(checkLookups([], 25).ok, false);
  assert.equal(checkLookups(Array.from({ length: 26 }, () => ({ player: 'A' })), 25).ok, false);
  assert.equal(checkLookups('nope', 25).ok, false);
});
