import { createEspn } from '../src/espn.js';
import { createLookup } from '../src/lookup.js';

export const NOW = Date.parse('2026-12-12T20:00:00Z');
const team = (id, abbr, location, name) => ({ id, abbreviation: abbr, location, name, displayName: `${location} ${name}` });
const KC = team('12', 'KC', 'Kansas City', 'Chiefs');
const BUF = team('2', 'BUF', 'Buffalo', 'Bills');
const ARI = team('22', 'ARI', 'Arizona', 'Cardinals');
const ATL = team('1', 'ATL', 'Atlanta', 'Falcons');
const DEN = team('7', 'DEN', 'Denver', 'Nuggets');
const BOS = team('2', 'BOS', 'Boston', 'Celtics');
const BKN = team('17', 'BKN', 'Brooklyn', 'Nets');

// Shapes mirror live ESPN responses captured 2026-12-12 (fields we do not read are omitted).
const injury = (athleteId, first, last, tm, pos, status, details = null, shortComment = 'note') => ({
  id: `n${athleteId}`, shortComment, status, date: '2026-12-12T10:00Z',
  athlete: { displayName: `${first} ${last}`, position: { abbreviation: pos }, team: tm,
    links: [{ href: `https://www.espn.com/nfl/player/_/id/${athleteId}/x` }] },
  type: { description: status.toLowerCase() }, ...(details ? { details } : {}),
});
const report = (tm, injuries) => ({ id: tm.id, displayName: tm.displayName, injuries });

const INJURIES = {
  nfl: { injuries: [
    report(KC, [injury('3139477', 'Patrick', 'Mahomes', KC, 'QB', 'Active', { type: 'Ankle', returnDate: '2026-12-13' }, 'threw for 300 yards'), injury('4591008', 'Omarr', 'Norman-Lott', KC, 'DT', 'Out', { type: 'Knee', location: 'Leg', returnDate: '2026-12-21' })]),
    report(ATL, [injury('3045527', 'Samson', 'Ebukam', ATL, 'DE', 'Questionable', { type: 'Hamstring', location: 'Leg', returnDate: '2026-12-13' })]),
    report(ARI, [injury('1', 'Doug', 'Doubty', ARI, 'WR', 'Doubtful'), injury('2', 'Ira', 'Reserved', ARI, 'LB', 'Injured Reserve'), injury('3', 'Pete', 'Pup', ARI, 'TE', 'Physically Unable to Perform'), injury('4', 'Sam', 'Suspended', ARI, 'CB', 'Suspension')]),
  ] },
  nba: { injuries: [report(BOS, [injury('4251', 'Paul', 'George', BOS, 'F', 'Day-To-Day', { type: 'Rest', returnDate: '2026-12-13' })])] },
  nhl: { injuries: [] },
  mlb: { injuries: [] },
};

const hit = (id, name, league, tm, pos = 'QB') => ({ id, type: 'player', displayName: name, league, position: { abbreviation: pos }, teamRelationships: [{ core: tm }] });
const SEARCH = {
  mahomes: [hit('3139477', 'Patrick Mahomes', 'nfl', KC)],
  'josh allen': [hit('3918298', 'Josh Allen', 'nfl', BUF), hit('17102', 'Josh Allen', 'nfl', ARI, 'LB'), hit('4892153', 'Josh Allen', 'college-football', team('17', 'CMS', 'Claremont', 'Stags'))],
  'nikola jokic': [hit('3112335', 'Nikola Jokic', 'nba', DEN, 'C')],
  'nikola jokić': [hit('3112335', 'Nikola Jokic', 'nba', DEN, 'C')],
  'paul george': [hit('4251', 'Paul George', 'nba', BOS, 'F')],
  'connor mcdavid': [hit('3895074', 'Connor McDavid', 'nhl', team('6', 'EDM', 'Edmonton', 'Oilers'), 'C')],
  'samson ebukam': [hit('3045527', 'Samson Ebukam', 'nfl', ATL, 'DE')],
};

const event = (id, date, state, description, home, away) => ({
  id, date, status: { type: { state, description } },
  competitions: [{ competitors: [{ homeAway: 'home', team: home }, { homeAway: 'away', team: away }] }],
});
const GAMES = {
  '20261213': {
    nfl: [event('g1', '2026-12-13T18:00Z', 'pre', 'Scheduled', ATL, KC), event('g2', '2026-12-13T21:25Z', 'pre', 'Postponed', BUF, ARI)],
    nba: [event('g3', '2026-12-13T20:00Z', 'pre', 'Scheduled', BKN, BOS), event('g5', '2026-12-13T02:30Z', 'pre', 'Scheduled', DEN, team('9', 'UTAH', 'Utah', 'Jazz'))],
  },
  '20261212': { nba: [event('g4', '2026-12-12T02:30Z', 'post', 'Final', DEN, BOS)] },
};

/** Stub for fetchJson: routes ESPN URLs to the fixtures above. `calls` records every URL. */
export function stubJson({ failInjuries = false, failGames = false } = {}) {
  const calls = [];
  const getJson = async (url) => {
    calls.push(url);
    const u = new URL(url);
    const league = u.pathname.split('/').at(-2);
    if (u.pathname.endsWith('/injuries')) {
      if (failInjuries) throw new Error('ESPN 503 for injuries');
      return INJURIES[league];
    }
    if (u.pathname.endsWith('/scoreboard')) {
      if (failGames) throw new Error('ESPN 503 for scoreboard');
      return { events: GAMES[u.searchParams.get('dates')]?.[league] ?? [] };
    }
    if (u.pathname.endsWith('/search')) {
      const items = SEARCH[u.searchParams.get('query').toLowerCase()] ?? [];
      const only = u.searchParams.get('league');
      return { items: only ? items.filter((i) => i.league === only) : items };
    }
    throw new Error(`unexpected url ${url}`);
  };
  return { getJson, calls };
}

export function makeService(opts) {
  const stub = stubJson(opts);
  const espn = createEspn({ getJson: stub.getJson, now: () => NOW });
  return { ...createLookup({ espn }), espn, calls: stub.calls };
}
