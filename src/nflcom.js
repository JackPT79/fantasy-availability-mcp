import { fetch } from 'undici';
import { normalizeName } from './normalize.js';

/** NFL.com's weekly injury report lists the official game-status designation (Questionable/Doubtful/Out). */
export const NFLCOM_INJURIES = 'https://www.nfl.com/injuries/';
const SUFFIX = / (jr|sr|ii|iii|iv|v)$/;
const GAME_STATUSES = new Set(['questionable', 'doubtful', 'out']);

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
export const nameKey = (name) => normalizeName(name).replace(SUFFIX, '');

/**
 * Parses NFL.com /injuries/ HTML into [{ team, name, gameStatus }] for rows that carry a game status.
 * Each team block is a `d3-o-section-sub-title` heading (team nickname) followed by a table whose
 * columns are Player, Position, Injuries, Practice Status, Game Status.
 */
export function parseNflcomInjuries(html) {
  const rows = [];
  const blocks = String(html ?? '').split(/d3-o-section-sub-title">/);
  for (const block of blocks.slice(1)) {
    const team = text(block.slice(0, block.indexOf('</span>')));
    for (const tr of block.match(/<tr>[\s\S]*?<\/tr>/g) ?? []) {
      const cells = (tr.match(/<td[\s\S]*?<\/td>/g) ?? []).map(text);
      if (cells.length < 5) continue;
      const gameStatus = cells[4];
      if (GAME_STATUSES.has(gameStatus.toLowerCase())) rows.push({ team, name: cells[0], gameStatus });
    }
  }
  return rows;
}

/** Finds the NFL.com game status for a player on a team (nickname match), or null. */
export function findGameStatus(rows, name, teamNickname) {
  const n = nameKey(name);
  const team = normalizeName(teamNickname);
  const hits = rows.filter((r) => nameKey(r.name) === n && (!team || normalizeName(r.team) === team));
  return hits.length === 1 ? hits[0].gameStatus : null;
}

export async function fetchNflcomInjuries() {
  const res = await fetch(NFLCOM_INJURIES, {
    signal: AbortSignal.timeout(10_000),
    headers: { 'user-agent': 'Mozilla/5.0', accept: 'text/html' },
  });
  if (!res.ok) throw new Error(`NFL.com ${res.status}`);
  return parseNflcomInjuries(await res.text());
}

/** Cached NFL.com game statuses; resolves to [] on any failure so ESPN stays the fallback. */
export function createNflcom({ load = fetchNflcomInjuries, ttlMs = 60_000, now = Date.now } = {}) {
  let hit = null;
  return () => {
    if (hit && now() - hit.at < ttlMs) return hit.promise;
    const promise = load().catch(() => []);
    hit = { at: now(), promise };
    return promise;
  };
}
