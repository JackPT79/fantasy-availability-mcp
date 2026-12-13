import test from 'node:test';
import assert from 'node:assert/strict';
import { INSIDE_WINDOW, earliestRecheckAfter, recheck } from '../src/recheck.js';
import { createRpc } from '../src/mcp.js';
import { makeService } from './fixtures.js';

const START = '2027-01-03T18:00:00Z';
const START_MS = Date.parse(START);
const HOUR = 3_600_000;
const game = (gameStatus = 'scheduled', startTime = START) => ({ opponent: 'X', startTime, gameStatus });
const none = { recheckAfter: null, recheckReason: null };

const OFFSETS = {
  nfl: [90, 'NFL official inactives drop ~90 min before kickoff.'],
  nba: [30, 'NBA starting lineups and late scratches lock ~30 min before tipoff.'],
  nhl: [30, 'NHL warmups and scratches drop ~30 min before puck drop.'],
  mlb: [60, 'MLB lineups and late scratches confirm ~60 min before first pitch.'],
};

for (const [league, [minutes, reason]] of Object.entries(OFFSETS)) {
  for (const recommendation of ['MONITOR', 'PIVOT']) {
    test(`{league} {recommendation}: recheckAfter is {minutes} min before start`.replace('{league}', league).replace('{recommendation}', recommendation).replace('{minutes}', minutes), () => {
      const r = recheck({ recommendation, league, nextGame: game() }, START_MS - 6 * HOUR);
      assert.deepEqual(r, { recheckAfter: new Date(START_MS - minutes * 60_000).toISOString(), recheckReason: reason });
      assert.match(r.recheckAfter, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    });
  }
}

test('inside the pre-game window (before start): null + recheck-now note, including exactly at the offset', () => {
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: 'nfl', nextGame: game() }, START_MS - 60 * 60_000), { recheckAfter: null, recheckReason: INSIDE_WINDOW });
  assert.deepEqual(recheck({ recommendation: 'PIVOT', league: 'nba', nextGame: game() }, START_MS - 30 * 60_000), { recheckAfter: null, recheckReason: INSIDE_WINDOW });
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: 'mlb', nextGame: game() }, START_MS - 60_000), { recheckAfter: null, recheckReason: INSIDE_WINDOW });
});

test('START, SIT and UNKNOWN always get null / null', () => {
  for (const recommendation of ['START', 'SIT', 'UNKNOWN']) {
    assert.deepEqual(recheck({ recommendation, league: 'nfl', nextGame: game() }, START_MS - 6 * HOUR), none);
  }
});

test('in_progress, final, already started, missing or unparseable start, unknown league: null / null', () => {
  const now = START_MS - 6 * HOUR;
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: 'nfl', nextGame: game('in_progress') }, now), none);
  assert.deepEqual(recheck({ recommendation: 'PIVOT', league: 'nba', nextGame: game('final') }, now), none);
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: 'nfl', nextGame: game() }, START_MS), none);
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: 'nfl', nextGame: game() }, START_MS + HOUR), none);
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: 'nfl', nextGame: null }, now), none);
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: 'nfl', nextGame: game('scheduled', null) }, now), none);
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: 'nfl', nextGame: game('scheduled', 'not a date') }, now), none);
  assert.deepEqual(recheck({ recommendation: 'MONITOR', league: null, nextGame: game() }, now), none);
});

test('earliestRecheckAfter: earliest non-null across mixed players, null when all null or empty', () => {
  const mixed = [{ recheckAfter: '2027-01-03T17:30:00.000Z' }, { recheckAfter: null }, { recheckAfter: '2027-01-03T16:30:00.000Z' }, { recheckAfter: '2027-01-04T01:00:00.000Z' }];
  assert.equal(earliestRecheckAfter(mixed), '2027-01-03T16:30:00.000Z');
  assert.equal(earliestRecheckAfter([{ recheckAfter: null }, {}]), null);
  assert.equal(earliestRecheckAfter([]), null);
});

test('lookup records carry recheckAfter / recheckReason on every player (fixture-backed)', async () => {
  const results = await makeService().lookupMany([{ player: 'Samson Ebukam', league: 'nfl' }, { player: 'mahomes', league: 'nfl' }, { player: 'Zzzz Nobody' }]);
  for (const r of results) {
    assert.ok('recheckAfter' in r && 'recheckReason' in r, JSON.stringify(r));
  }
  assert.equal(results[1].recommendation, 'START');
  assert.equal(results[1].recheckAfter, null);
  assert.equal(results[1].recheckReason, null);
  assert.equal(results[2].recommendation, 'UNKNOWN');
  assert.equal(results[2].recheckAfter, null);
});

test('check_lineup_availability returns { results, earliestRecheckAfter }', async () => {
  const rpc = createRpc(makeService());
  const { result } = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_lineup_availability', arguments: { players: [{ player: 'mahomes' }, { player: 'Samson Ebukam', league: 'nfl' }] } } });
  assert.equal(result.structuredContent.results.length, 2);
  assert.ok('earliestRecheckAfter' in result.structuredContent);
  assert.equal(result.structuredContent.earliestRecheckAfter, earliestRecheckAfter(result.structuredContent.results));
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  const inj = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_team_injuries', arguments: { league: 'nfl' } } });
  assert.ok(!('earliestRecheckAfter' in inj.result.structuredContent));
});
