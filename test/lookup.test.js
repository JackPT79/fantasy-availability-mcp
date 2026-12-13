import test from 'node:test';
import assert from 'node:assert/strict';
import { createEspn } from '../src/espn.js';
import { NOW, makeService, stubJson } from './fixtures.js';

test('healthy player not on the injury report: ACTIVE / START with next game', async () => {
  const r = await makeService().lookup({ player: 'Nikola Jokić', league: 'nba' });
  assert.equal(r.playerName, 'Nikola Jokic');
  assert.equal(r.status, 'ACTIVE');
  assert.equal(r.team, 'Denver Nuggets');
  assert.equal(r.position, 'C');
  assert.match(r.reason, /Not on the injury report/);
  assert.equal(r.confidence, 'high');
  assert.equal(r.sourceUrl, 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries');
  assert.equal(r.recommendation, 'START');
  assert.equal(r.nextGame.opponent, 'Utah Jazz');
  assert.equal(r.nextGame.homeAway, 'home');
});

test('"Active" rows carry news, not injuries: note and return date are dropped', async () => {
  const r = await makeService().lookup({ player: 'mahomes', league: 'nfl' });
  assert.equal(r.status, 'ACTIVE');
  assert.equal(r.recommendation, 'START');
  assert.equal(r.injuryNote, null);
  assert.equal(r.expectedReturn, null);
  assert.deepEqual(r.nextGame, { opponent: 'Atlanta Falcons', opponentAbbr: 'ATL', homeAway: 'away', startTime: '2026-12-13T18:00Z', gameStatus: 'scheduled' });
});

test('questionable player: MONITOR with injury note, return date and next game', async () => {
  const r = await makeService().lookup({ player: 'Samson Ebukam', league: 'nfl' });
  assert.equal(r.status, 'QUESTIONABLE');
  assert.equal(r.recommendation, 'MONITOR');
  assert.equal(r.injuryNote, 'Hamstring (Leg) - note');
  assert.equal(r.expectedReturn, '2026-12-13');
  assert.equal(r.nextGame.homeAway, 'home');
  assert.equal(r.nextGame.opponent, 'Kansas City Chiefs');
});

test('day-to-day NBA player skips finished games and finds the next one', async () => {
  const r = await makeService().lookup({ player: 'Paul George', league: 'nba' });
  assert.equal(r.status, 'DAY_TO_DAY');
  assert.equal(r.recommendation, 'MONITOR');
  assert.equal(r.nextGame.opponent, 'Brooklyn Nets');
  assert.equal(r.nextGame.homeAway, 'away');
});

test('healthy player with no game in the window is SIT (bye/offseason)', async () => {
  const r = await makeService().lookup({ player: 'Connor McDavid', league: 'nhl' });
  assert.equal(r.status, 'ACTIVE');
  assert.equal(r.nextGame, null);
  assert.equal(r.recommendation, 'SIT');
  assert.match(r.reason, /No game scheduled/);
});

test('postponed games are skipped when picking the next game', async () => {
  const r = await makeService().lookup({ player: 'Josh Allen', league: 'nfl', team: 'BUF' });
  assert.equal(r.team, 'Buffalo Bills');
  assert.equal(r.nextGame, null);
});

test('ambiguous name: first ESPN hit wins, medium confidence, alternatives listed, team pins it', async () => {
  const svc = makeService();
  const amb = await svc.lookup({ player: 'Josh Allen', league: 'auto' });
  assert.equal(amb.team, 'Buffalo Bills');
  assert.equal(amb.confidence, 'medium');
  assert.match(amb.reason, /also matches Josh Allen \(ARI\)/);
  const pinned = await svc.lookup({ player: 'Josh Allen', league: 'auto', team: 'Arizona' });
  assert.equal(pinned.team, 'Arizona Cardinals');
  assert.equal(pinned.position, 'LB');
  assert.equal(pinned.confidence, 'high');
});

test('non-pro leagues in search results are ignored', async () => {
  const r = await makeService().lookup({ player: 'Josh Allen', league: 'auto', team: 'Claremont' });
  assert.equal(r.status, 'UNKNOWN');
});

test('unknown player: UNKNOWN / UNKNOWN with error, never throws', async () => {
  const r = await makeService().lookup({ player: 'Zzzz Nobody', league: 'auto' }, 7);
  assert.equal(r.status, 'UNKNOWN');
  assert.equal(r.recommendation, 'UNKNOWN');
  assert.equal(r.inputIndex, 7);
  assert.equal(r.query, 'Zzzz Nobody');
  assert.match(r.error, /not found/);
});

test('injury report fetch failure: UNKNOWN with upstream error', async () => {
  const r = await makeService({ failInjuries: true }).lookup({ player: 'Paul George', league: 'nba' });
  assert.equal(r.status, 'UNKNOWN');
  assert.match(r.error, /Upstream ESPN error/);
});

test('schedule fetch failure: status still returned, low confidence, no false SIT', async () => {
  const r = await makeService({ failGames: true }).lookup({ player: 'Nikola Jokic', league: 'nba' });
  assert.equal(r.status, 'ACTIVE');
  assert.equal(r.recommendation, 'START');
  assert.equal(r.nextGame, null);
  assert.equal(r.confidence, 'low');
});

test('lookupMany keeps input order and inputIndex; onResult true stops early', async () => {
  const svc = makeService();
  const qs = ['Paul George', 'Zzzz', 'mahomes'].map((player) => ({ player }));
  const all = await svc.lookupMany(qs, { concurrency: 2 });
  assert.deepEqual(all.map((r) => r.inputIndex), [0, 1, 2]);
  assert.deepEqual(all.map((r) => r.status), ['DAY_TO_DAY', 'UNKNOWN', 'ACTIVE']);
  const stopped = await svc.lookupMany(qs, { concurrency: 1, onResult: () => true });
  assert.equal(stopped.length, 1);
});

test('get team injuries: filters by team and hides ACTIVE rows', async () => {
  const rows = await makeService().teamInjuries({ league: 'nfl', team: 'chiefs' });
  assert.deepEqual(rows.map((r) => [r.playerName, r.status]), [['Omarr Norman-Lott', 'OUT']]);
  const league = await makeService().teamInjuries({ league: 'nfl' });
  assert.deepEqual(league.map((r) => r.status).sort(), ['DOUBTFUL', 'IR', 'OUT', 'PUP', 'QUESTIONABLE', 'SUSPENDED']);
});

test('ESPN responses are cached within the TTL, refetched after it, failures are not cached', async () => {
  let now = NOW;
  const stub = stubJson();
  const espn = createEspn({ getJson: stub.getJson, ttlMs: 60_000, now: () => now });
  await espn.injuries('nba');
  await espn.injuries('nba');
  assert.equal(stub.calls.length, 1);
  now += 61_000;
  await espn.injuries('nba');
  assert.equal(stub.calls.length, 2);
  let fail = true;
  const flaky = createEspn({ getJson: async (u) => { if (fail) throw new Error('boom'); return stub.getJson(u); }, now: () => now });
  await assert.rejects(flaky.injuries('nba'));
  fail = false;
  assert.equal((await flaky.injuries('nba')).length, 1);
});

test('games lookahead requests 9 ET days per league and drops finished games', async () => {
  const stub = stubJson();
  const espn = createEspn({ getJson: stub.getJson, now: () => NOW });
  const games = await espn.games('nba');
  assert.equal(stub.calls.filter((u) => u.includes('/scoreboard')).length, 9);
  assert.ok(games.every((g) => g.state !== 'post'));
});
