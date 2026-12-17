import { LEAGUE_IDS, injuriesUrl } from './espn.js';
import { decide, mapStatus } from './decision.js';
import { nameScore, normalizeName, teamMatches } from './normalize.js';
import { recheck } from './recheck.js';
import { createNflcom, findGameStatus, NFLCOM_INJURIES } from './nflcom.js';

const SKIPPED_GAME = /postponed|canceled|cancelled/;

const base = (query, index) => ({
  inputIndex: index,
  query: query.player ?? null,
  playerName: null, playerId: null, league: null, team: null, position: null,
  status: 'UNKNOWN', injuryNote: null, expectedReturn: null, nextGame: null,
  recommendation: 'UNKNOWN', reason: '', recheckAfter: null, recheckReason: null, confidence: 'low',
  checkedAt: new Date().toISOString(), sourceUrl: null, error: null,
});

const unknown = (query, index, error) => ({ ...base(query, index), reason: error, error });

function nextGameFor(games, teamId) {
  for (const g of games) {
    if (SKIPPED_GAME.test(g.gameStatus)) continue;
    const me = g.teams.find((t) => t.id === teamId);
    const opp = g.teams.find((t) => t.id !== teamId);
    if (me && opp) {
      return { opponent: opp.displayName, opponentAbbr: opp.abbr, homeAway: me.homeAway, startTime: g.startTime, gameStatus: g.gameStatus };
    }
  }
  return null;
}

const injuryNote = (i) => [[i.type, i.location && i.location !== 'Not Specified' ? `(${i.location})` : null].filter(Boolean).join(' '), i.comment].filter(Boolean).join(' - ') || null;

/** Ranks ESPN search hits (already in ESPN relevance order) by name score; team filter is applied first. */
export function pickCandidate(query, hits) {
  const scored = hits
    .filter((h) => !query.team || teamMatches(h.team, query.team))
    .map((h) => ({ h, score: nameScore(query.player, h.name) }))
    .filter((c) => c.score > 0);
  const top = Math.max(0, ...scored.map((c) => c.score));
  const best = scored.filter((c) => c.score === top).map((c) => c.h);
  return best.length ? { candidate: best[0], score: top, alternatives: best.slice(1) } : null;
}

/**
 * NFL only: ESPN's injury `status` is the roster designation, so a player on IR who was designated to
 * return shows "Injured Reserve" even after the team lists a game status (e.g. Derwin James Jr., IR-R but
 * Questionable on NFL.com, 2026-12-17). Prefer NFL.com's official game status when it lists one.
 */
const ROSTER_STATUSES = new Set(['IR', 'PUP']);

export function createLookup({ espn, nflcom = createNflcom() }) {
  async function gameStatusFor(league, name, team) {
    if (league !== 'nfl' || !name) return null;
    const gs = findGameStatus(await nflcom(), name, team?.name);
    return gs ? mapStatus(gs) : null;
  }

  async function resolve(query) {
    const leagues = query.league === 'auto' ? LEAGUE_IDS : [query.league];
    const searched = await espn.search(query.player, query.league === 'auto' ? null : query.league).catch(() => []);
    const found = pickCandidate(query, searched);
    if (found) return found;
    // Fallback: the player may be missing from search but present on a league injury report.
    for (const league of leagues) {
      const rows = (await espn.injuries(league).catch(() => [])).map((r) => ({ ...r, league }));
      const hit = pickCandidate(query, rows);
      if (hit) return { ...hit, fromReport: true };
    }
    return null;
  }

  async function lookup(rawQuery, index = 0) {
    const query = { player: String(rawQuery.player ?? '').trim(), league: rawQuery.league ?? 'auto', team: rawQuery.team?.trim() || null };
    if (!query.player) return unknown(query, index, 'Missing player name.');
    try {
      const found = await resolve(query);
      if (!found) return unknown(query, index, `Player not found in ${query.league === 'auto' ? 'NFL/NBA/NHL/MLB' : query.league.toUpperCase()}.`);
      const { candidate, score, alternatives } = found;
      const league = candidate.league;
      const [injuries, games] = await Promise.all([espn.injuries(league), espn.games(league).catch(() => null)]);
      const row = injuries.find((i) => (i.athleteId && i.athleteId === candidate.athleteId) ||
        (i.team.id === candidate.team?.id && normalizeName(i.name) === normalizeName(candidate.name)));
      const team = row?.team ?? candidate.team;
      let status = row ? mapStatus(row.status) : 'ACTIVE';
      let gameStatusSource = null;
      if (league === 'nfl') {
        const gs = await gameStatusFor(league, candidate.name, team);
        // A listed game status wins over a season-roster status (IR/PUP); otherwise it only fills gaps.
        if (gs && gs !== status && (ROSTER_STATUSES.has(status) || !row)) {
          gameStatusSource = `${status} on ESPN's report; ${gs} game status on NFL.com`;
          status = gs;
        }
      }
      const nextGame = games && team ? nextGameFor(games, team.id) : null;
      const { recommendation, reason } = decide({ status, nextGame, scheduleOk: games !== null });
      const ambiguous = alternatives.length > 0;
      return {
        ...base(query, index),
        playerName: candidate.name, playerId: candidate.athleteId, league,
        team: team?.displayName ?? null, position: row?.position ?? candidate.position,
        status, injuryNote: row && status !== 'ACTIVE' ? injuryNote(row) : null, expectedReturn: row && status !== 'ACTIVE' ? row.returnDate : null,
        nextGame, recommendation, ...recheck({ recommendation, league, nextGame }),
        reason: [reason, gameStatusSource ? `Game status overrides roster status (${gameStatusSource}).` : null, row || gameStatusSource ? null : 'Not on the injury report.', ambiguous ? `Ambiguous name, also matches ${alternatives.map((a) => `${a.name} (${a.team?.abbr ?? a.league})`).join(', ')}; pass team to pin it.` : null].filter(Boolean).join(' '),
        confidence: games === null || found.fromReport ? 'low' : score === 3 && !ambiguous ? 'high' : 'medium',
        sourceUrl: gameStatusSource ? NFLCOM_INJURIES : injuriesUrl(league),
      };
    } catch (err) {
      return unknown(query, index, `Upstream ESPN error: ${err.message}`);
    }
  }

  async function lookupMany(queries, { concurrency = 5, onResult } = {}) {
    const results = new Array(queries.length);
    let next = 0;
    const worker = async () => {
      while (next < queries.length) {
        const i = next++;
        results[i] = await lookup(queries[i], i);
        if (await onResult?.(results[i])) next = queries.length;
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queries.length) }, worker));
    return results.filter(Boolean);
  }

  async function teamInjuries({ league, team }) {
    const withStatus = await Promise.all((await espn.injuries(league)).map(async (r) => {
      const espnStatus = mapStatus(r.status);
      const gs = ROSTER_STATUSES.has(espnStatus) ? await gameStatusFor(league, r.name, r.team) : null;
      return { r, status: gs ?? espnStatus };
    }));
    const rows = withStatus.filter(({ r, status }) => (!team || teamMatches(r.team, team)) && status !== 'ACTIVE');
    return rows.map(({ r, status }) => ({
      league, playerName: r.name, playerId: r.athleteId, team: r.team.displayName, position: r.position,
      status, injuryNote: injuryNote(r), expectedReturn: r.returnDate, updatedAt: r.updatedAt,
    }));
  }

  return { lookup, lookupMany, teamInjuries };
}
