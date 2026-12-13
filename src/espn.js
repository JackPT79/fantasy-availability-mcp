import { fetch } from 'undici';

export const LEAGUES = {
  nfl: { sport: 'football' },
  nba: { sport: 'basketball' },
  nhl: { sport: 'hockey' },
  mlb: { sport: 'baseball' },
};
export const LEAGUE_IDS = Object.keys(LEAGUES);

const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const SEARCH = 'https://site.web.api.espn.com/apis/common/v3/search';
const LOOKAHEAD_DAYS = 8;
const DAY_MS = 86_400_000;

export const injuriesUrl = (league) => `${SITE}/${LEAGUES[league].sport}/${league}/injuries`;
const scoreboardUrl = (league, yyyymmdd) => `${SITE}/${LEAGUES[league].sport}/${league}/scoreboard?dates=${yyyymmdd}`;
const searchUrl = (query, league, limit) =>
  `${SEARCH}?${new URLSearchParams({ query, limit: String(limit), type: 'player', ...(league ? { league } : {}) })}`;

export async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`ESPN ${res.status} for ${new URL(url).pathname}`);
  return res.json();
}

const etDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(ms).replaceAll('-', '');
const athleteIdFromLinks = (links) => links?.map((l) => /\/id\/(\d+)/.exec(l.href ?? '')?.[1]).find(Boolean) ?? null;
const teamOf = (t) => (t ? { id: String(t.id), abbr: t.abbreviation ?? null, name: t.name ?? null, location: t.location ?? null, displayName: t.displayName ?? null } : null);

/** Shapes below were verified against live ESPN responses on 2026-12-12. */
export function slimInjuries(json) {
  return (json.injuries ?? []).flatMap((t) =>
    (t.injuries ?? []).map((i) => ({
      athleteId: athleteIdFromLinks(i.athlete?.links),
      name: i.athlete?.displayName ?? null,
      position: i.athlete?.position?.abbreviation ?? null,
      team: teamOf(i.athlete?.team) ?? { id: String(t.id), abbr: null, name: null, location: null, displayName: t.displayName },
      status: i.status ?? i.type?.description ?? null,
      type: i.details?.type ?? null,
      location: i.details?.location ?? null,
      returnDate: i.details?.returnDate ?? null,
      comment: i.shortComment ?? null,
      updatedAt: i.date ?? null,
    })),
  );
}

export function slimSearch(json) {
  return (json.items ?? [])
    .filter((i) => i.type === 'player' && LEAGUES[i.league] && !i.isRetired)
    .map((i) => ({
      athleteId: String(i.id),
      name: i.displayName,
      league: i.league,
      position: i.position?.abbreviation ?? null,
      team: teamOf(i.teamRelationships?.[0]?.core),
    }));
}

export function slimEvents(json) {
  return (json.events ?? []).flatMap((e) => {
    const comp = e.competitions?.[0];
    const state = e.status?.type?.state;
    if (!comp || !state) return [];
    return [{
      id: e.id,
      startTime: e.date,
      state,
      gameStatus: String(e.status.type.description ?? state).toLowerCase().replaceAll(' ', '_'),
      teams: (comp.competitors ?? []).map((c) => ({ ...teamOf(c.team), homeAway: c.homeAway })),
    }];
  });
}

/** TTL cache with in-flight de-duplication. Failures are never cached. */
function memo(ttlMs, now) {
  const store = new Map();
  return (key, load) => {
    const hit = store.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.promise;
    const promise = load();
    store.set(key, { at: now(), promise });
    promise.catch(() => store.get(key)?.promise === promise && store.delete(key));
    return promise;
  };
}

export function createEspn({ getJson = fetchJson, ttlMs = 60_000, now = Date.now } = {}) {
  const cached = memo(ttlMs, now);
  return {
    injuries: (league) => cached(`inj:${league}`, async () => slimInjuries(await getJson(injuriesUrl(league)))),
    search: (query, league) =>
      cached(`q:${league ?? 'auto'}:${query}`, async () => slimSearch(await getJson(searchUrl(query, league, league ? 10 : 25)))),
    /** Upcoming and in-progress games (finished ones dropped) for the next ${LOOKAHEAD_DAYS} days. */
    games: (league) =>
      cached(`games:${league}`, async () => {
        const start = now() - 12 * 3_600_000;
        const days = [...new Set(Array.from({ length: LOOKAHEAD_DAYS + 1 }, (_, d) => etDay(start + d * DAY_MS)))];
        const perDay = await Promise.all(days.map(async (d) => slimEvents(await getJson(scoreboardUrl(league, d)))));
        return perDay.flat().filter((e) => e.state !== 'post').sort((a, b) => a.startTime.localeCompare(b.startTime));
      }),
  };
}
