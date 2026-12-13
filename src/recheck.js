const MINUTE_MS = 60_000;

/** Minutes before nextGame.startTime when each league's pre-game actives / lineup news lands, with the reason text. */
export const RECHECK_RULES = {
  nfl: [90, 'NFL official inactives drop ~90 min before kickoff.'],
  nba: [30, 'NBA starting lineups and late scratches lock ~30 min before tipoff.'],
  nhl: [30, 'NHL warmups and scratches drop ~30 min before puck drop.'],
  mlb: [60, 'MLB lineups and late scratches confirm ~60 min before first pitch.'],
};

export const INSIDE_WINDOW = 'Already inside pre-game actives window; recheck now before lock.';
const NONE = { recheckAfter: null, recheckReason: null };
const PENDING = new Set(['MONITOR', 'PIVOT']);
const STARTED = new Set(['in_progress', 'final']);

/**
 * When an agent should check back on a MONITOR / PIVOT player: the league offset before a scheduled future game.
 * Inside that window already -> recheckAfter null + INSIDE_WINDOW. Anything else -> both null.
 */
export function recheck({ recommendation, league, nextGame }, now = Date.now()) {
  if (!PENDING.has(recommendation) || !nextGame || STARTED.has(nextGame.gameStatus)) return NONE;
  const rule = RECHECK_RULES[league];
  const startMs = Date.parse(nextGame.startTime);
  if (!rule || !Number.isFinite(startMs) || startMs <= now) return NONE;
  const atMs = startMs - rule[0] * MINUTE_MS;
  if (atMs <= now) return { recheckAfter: null, recheckReason: INSIDE_WINDOW };
  return { recheckAfter: new Date(atMs).toISOString(), recheckReason: rule[1] };
}

/** Earliest non-null recheckAfter across player records (ISO UTC strings compare chronologically), or null. */
export function earliestRecheckAfter(results) {
  const times = results.map((r) => r.recheckAfter).filter(Boolean).sort();
  return times[0] ?? null;
}

/** Lineup envelope shared by check_lineup_availability and batch POST /availability. */
export const lineupEnvelope = (results) => ({ results, earliestRecheckAfter: earliestRecheckAfter(results) });
