import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEspn } from '../src/espn.js';
import { createLookup } from '../src/lookup.js';
import { parseNflcomInjuries, findGameStatus } from '../src/nflcom.js';

// Real payloads captured 2026-12-17: ESPN league injury report (LAC + SF) and NFL.com /injuries/ (Thursday game).
const espnInjuries = JSON.parse(readFileSync(new URL('./fixtures/espn-nfl-injuries-2026-12-17.json', import.meta.url)));
const nflHtml = readFileSync(new URL('./fixtures/nflcom-injuries-2026-12-17-thursday.html', import.meta.url), 'utf8');
const LAC = { id: '24', abbreviation: 'LAC', name: 'Chargers', location: 'Los Angeles', displayName: 'Los Angeles Chargers' };
const SF = { id: '25', abbreviation: 'SF', name: '49ers', location: 'San Francisco', displayName: 'San Francisco 49ers' };

const search = {
  'derwin james jr.': ['3691739', 'Derwin James Jr.', LAC, 'S'],
  'denzel perryman': null, 'rashawn slater': null, 'tre harris': null, 'kimani vidal': null, "tre' harris": null,
};
function athleteFromReport(name) {
  for (const t of espnInjuries.injuries) for (const i of t.injuries) {
    if (i.athlete.displayName.toLowerCase() === name) {
      const id = /\/id\/(\d+)/.exec(i.athlete.links[0].href)[1];
      return [id, i.athlete.displayName, i.athlete.team, i.athlete.position.abbreviation];
    }
  }
  return null;
}

function service({ nflRows = parseNflcomInjuries(nflHtml) } = {}) {
  const getJson = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/injuries')) return espnInjuries;
    if (u.pathname.endsWith('/scoreboard')) {
      const thu = u.searchParams.get('dates') === '20261217' || u.searchParams.get('dates') === '20261218';
      return { events: thu ? [{ id: 'g', date: '2026-12-18T01:15Z', status: { type: { state: 'pre', description: 'Scheduled' } },
        competitions: [{ competitors: [{ homeAway: 'home', team: LAC }, { homeAway: 'away', team: SF }] }] }] : [] };
    }
    if (u.pathname.endsWith('/search')) {
      const q = u.searchParams.get('query').toLowerCase();
      const a = search[q] ?? athleteFromReport(q);
      return { items: a ? [{ id: a[0], type: 'player', displayName: a[1], league: 'nfl', position: { abbreviation: a[3] }, teamRelationships: [{ core: a[2] }] }] : [] };
    }
    throw new Error(`unexpected url ${url}`);
  };
  const espn = createEspn({ getJson, now: () => Date.parse('2026-12-17T09:00:00Z') });
  return createLookup({ espn, nflcom: async () => nflRows });
}

test('NFL.com fixture lists Derwin James as Questionable for the Chargers', () => {
  const rows = parseNflcomInjuries(nflHtml);
  assert.deepEqual(rows.find((r) => r.name === 'Derwin James'), { team: 'Chargers', name: 'Derwin James', gameStatus: 'Questionable' });
  assert.equal(findGameStatus(rows, 'Derwin James Jr.', 'Chargers'), 'Questionable');
  assert.equal(findGameStatus(rows, "Tre' Harris", 'Chargers'), 'Questionable');
});

test('ESPN fixture has Derwin James Jr. as Injured Reserve with fantasyStatus IR-R (the field that produced IR)', () => {
  const row = espnInjuries.injuries.flatMap((t) => t.injuries).find((i) => i.athlete.displayName === 'Derwin James Jr.');
  assert.equal(row.status, 'Injured Reserve');
  assert.equal(row.details.fantasyStatus.abbreviation, 'IR-R');
});

test('regression: Derwin James Jr. (IR designated to return, Questionable on NFL.com) -> QUESTIONABLE / MONITOR', async () => {
  const r = await service().lookup({ player: 'Derwin James Jr.', league: 'nfl' });
  assert.equal(r.playerId, '3691739');
  assert.equal(r.team, 'Los Angeles Chargers');
  assert.equal(r.status, 'QUESTIONABLE');
  assert.equal(r.recommendation, 'MONITOR');
  assert.match(r.reason, /Game status overrides roster status/);
});

test('without NFL.com data the old ESPN roster status is kept (fallback)', async () => {
  const r = await service({ nflRows: [] }).lookup({ player: 'Derwin James Jr.', league: 'nfl' });
  assert.equal(r.status, 'IR');
  assert.equal(r.recommendation, 'SIT');
});

test('players still on IR with no NFL.com game status stay IR / SIT', async () => {
  for (const p of ['Denzel Perryman', 'Rashawn Slater']) {
    const r = await service().lookup({ player: p, league: 'nfl' });
    assert.equal(r.status, 'IR', p);
    assert.equal(r.recommendation, 'SIT', p);
  }
});

test('non-roster statuses keep ESPN values; team injuries list applies the same override', async () => {
  const svc = service();
  assert.equal((await svc.lookup({ player: 'Kimani Vidal', league: 'nfl' })).status, 'OUT');
  assert.equal((await svc.lookup({ player: "Tre' Harris", league: 'nfl' })).status, 'QUESTIONABLE');
  const list = await svc.teamInjuries({ league: 'nfl', team: 'LAC' });
  assert.equal(list.find((x) => x.playerName === 'Derwin James Jr.').status, 'QUESTIONABLE');
  assert.equal(list.find((x) => x.playerName === 'Denzel Perryman').status, 'IR');
});
