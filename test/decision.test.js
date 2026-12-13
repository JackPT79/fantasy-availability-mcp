import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, mapStatus } from '../src/decision.js';
import { nameScore, normalizeName, teamMatches } from '../src/normalize.js';

const game = { opponent: 'X', homeAway: 'home', startTime: '2026-12-13T18:00Z', gameStatus: 'scheduled' };

test('mapStatus maps every ESPN status string seen live', () => {
  const cases = { Active: 'ACTIVE', Probable: 'ACTIVE', Questionable: 'QUESTIONABLE', Doubtful: 'DOUBTFUL', Out: 'OUT',
    'Injured Reserve': 'IR', 'Day-To-Day': 'DAY_TO_DAY', Suspension: 'SUSPENDED', 'Physically Unable to Perform': 'PUP', PUP: 'PUP', '': 'UNKNOWN', weird: 'UNKNOWN' };
  for (const [raw, want] of Object.entries(cases)) assert.equal(mapStatus(raw), want, raw);
  assert.equal(mapStatus(null), 'UNKNOWN');
});

test('decide: every status maps to the right recommendation with a game', () => {
  const want = { ACTIVE: 'START', QUESTIONABLE: 'MONITOR', DAY_TO_DAY: 'MONITOR', DOUBTFUL: 'PIVOT', OUT: 'SIT', IR: 'SIT', PUP: 'SIT', SUSPENDED: 'SIT', UNKNOWN: 'UNKNOWN' };
  for (const [status, rec] of Object.entries(want)) assert.equal(decide({ status, nextGame: game }).recommendation, rec, status);
});

test('decide: no game in the window means SIT, unless the schedule fetch failed', () => {
  assert.equal(decide({ status: 'ACTIVE', nextGame: null }).recommendation, 'SIT');
  assert.equal(decide({ status: 'QUESTIONABLE', nextGame: null }).recommendation, 'SIT');
  assert.equal(decide({ status: 'ACTIVE', nextGame: null, scheduleOk: false }).recommendation, 'START');
  assert.equal(decide({ status: 'DOUBTFUL', nextGame: null, scheduleOk: false }).recommendation, 'PIVOT');
});

test('normalizeName strips accents, punctuation and case', () => {
  assert.equal(normalizeName('  Nikola Jokić '), 'nikola jokic');
  assert.equal(normalizeName("D'Andre Swift"), 'd andre swift');
  assert.equal(normalizeName('Amon-Ra St. Brown'), 'amon ra st brown');
});

test('nameScore: exact, partial, initials, suffixes, miss', () => {
  assert.equal(nameScore('PATRICK MAHOMES', 'Patrick Mahomes'), 3);
  assert.equal(nameScore('Nikola Jokić', 'Nikola Jokic'), 3);
  assert.equal(nameScore('Wydett Williams', 'Wydett Williams Jr.'), 3);
  assert.equal(nameScore('mahomes', 'Patrick Mahomes'), 2);
  assert.equal(nameScore('p mahomes', 'Patrick Mahomes'), 2);
  assert.equal(nameScore('mahom', 'Patrick Mahomes'), 1);
  assert.equal(nameScore('lebron', 'Patrick Mahomes'), 0);
  assert.equal(nameScore('', 'Patrick Mahomes'), 0);
});

test('teamMatches by abbreviation, city, nickname and full name', () => {
  const kc = { abbr: 'KC', name: 'Chiefs', location: 'Kansas City', displayName: 'Kansas City Chiefs' };
  for (const q of ['kc', 'KC', 'chiefs', 'Kansas City', 'kansas city chiefs']) assert.ok(teamMatches(kc, q), q);
  assert.ok(!teamMatches(kc, 'bills'));
  assert.ok(teamMatches(null, ''));
  assert.ok(!teamMatches(null, 'kc'));
});
