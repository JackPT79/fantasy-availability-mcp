import { readFileSync } from 'node:fs';
import Ajv from 'ajv';

const ajv = new Ajv({ strict: false, allErrors: true, useDefaults: true });
const inputSchema = JSON.parse(readFileSync(new URL('../.actor/input_schema.json', import.meta.url), 'utf8'));
const LEAGUE_ENUM = ['auto', 'nfl', 'nba', 'nhl', 'mlb'];

export const MAX_BATCH = 100;
export const MAX_LINEUP = 25;

const validateInput = ajv.compile(inputSchema);
const validateLookup = ajv.compile({
  type: 'object',
  properties: {
    player: { type: 'string', minLength: 1, maxLength: 100 },
    league: { enum: LEAGUE_ENUM, default: 'auto' },
    team: { type: 'string', maxLength: 60 },
  },
  required: ['player'],
  additionalProperties: false,
});

const describe = (errors) => errors.map((e) => `${e.instancePath || '(input)'} ${e.message}`).join('; ');

/** Validates one { player, league?, team? } lookup. Returns { ok, value | error }. */
export function checkLookup(raw) {
  const value = structuredClone(raw ?? {});
  return validateLookup(value) ? { ok: true, value } : { ok: false, error: describe(validateLookup.errors) };
}

export function checkLookups(list, max) {
  if (!Array.isArray(list) || !list.length) return { ok: false, error: 'lookups must be a non-empty array.' };
  if (list.length > max) return { ok: false, error: `At most ${max} lookups per request.` };
  const checked = list.map(checkLookup);
  const bad = checked.findIndex((c) => !c.ok);
  return bad >= 0 ? { ok: false, error: `lookups[${bad}]: ${checked[bad].error}` } : { ok: true, value: checked.map((c) => c.value) };
}

/** Validates Actor input (strict: unknown top-level keys rejected) and normalizes it to { lookups, concurrency }. */
export function parseActorInput(raw) {
  const input = structuredClone(raw ?? {});
  if (!validateInput(input)) return { ok: false, error: describe(validateInput.errors) };
  const { player, league, team, lookups, concurrency } = input;
  const list = lookups?.length ? lookups : player ? [{ player, league, team }] : [];
  if (!list.length) return { ok: false, error: 'Provide "player" or a non-empty "lookups" array.' };
  const checked = checkLookups(list.map((l) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined))), MAX_BATCH);
  return checked.ok ? { ok: true, lookups: checked.value, concurrency } : checked;
}

/** Demo lookup used when a normal run starts with no player and no lookups, so a bare Run click still succeeds. */
export const DEMO_LOOKUPS = [{ player: 'Patrick Mahomes', league: 'nfl' }];

export function withDemoLookups(raw) {
  const input = raw ?? {};
  const empty = !input.player && !(Array.isArray(input.lookups) && input.lookups.length);
  return empty ? { ...input, lookups: DEMO_LOOKUPS } : input;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const KNOWN_KEYS = ['player', 'league', 'team', 'lookups', 'concurrency'];
const okLeague = (v) => v === undefined || LEAGUE_ENUM.includes(v);

/**
 * Forgiving version of parseActorInput for normal runs: invalid input degrades to warnings and UNKNOWN error records
 * instead of failing the run. Returns { lookups, concurrency, warnings, errors, demo } where errors are UNKNOWN records.
 */
export function normalizeRunInput(raw) {
  const warnings = [];
  const errors = [];
  let input = raw;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = null; } }
  if (input === undefined || input === null) input = {};
  if (!isObj(input)) { warnings.push(`Input must be a JSON object, got ${Array.isArray(input) ? 'array' : typeof input}. Running the demo lookup.`); input = {}; }
  for (const k of Object.keys(input)) if (!KNOWN_KEYS.includes(k)) warnings.push(`Ignoring unknown input field "${k}".`);
  let concurrency = input.concurrency;
  if (concurrency !== undefined && !(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 10)) {
    const n = Math.round(Number(concurrency));
    concurrency = Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : 5;
    warnings.push(`concurrency must be an integer from 1 to 10; using ${concurrency}.`);
  }
  concurrency ??= 5;
  let league = input.league;
  if (typeof league === 'string') league = league.toLowerCase();
  if (!okLeague(league) || typeof league !== 'string' && league !== undefined) { warnings.push(`Unknown league "${input.league}"; using auto.`); league = 'auto'; }
  league ??= 'auto';
  const team = typeof input.team === 'string' ? input.team : undefined;
  if (input.team !== undefined && team === undefined) warnings.push('Ignoring non-text "team".');

  const errRecord = (query, index, error) => ({
    inputIndex: index, query: typeof query === 'string' ? query : null, playerName: null, playerId: null, league: null, team: null, position: null,
    status: 'UNKNOWN', injuryNote: null, expectedReturn: null, nextGame: null, recommendation: 'UNKNOWN', reason: error, recheckAfter: null,
    recheckReason: null, confidence: 'low', checkedAt: new Date().toISOString(), sourceUrl: null, error,
  });
  const one = (item, index) => {
    let it = item;
    if (typeof it === 'string') it = { player: it };
    if (!isObj(it)) { errors.push(errRecord(null, index, 'Lookup must be an object like { "player": "..." } or a player name.')); return null; }
    if (typeof it.player !== 'string' || !it.player.trim()) { errors.push(errRecord(null, index, 'Lookup is missing a non-empty "player" name.')); return null; }
    let lg = it.league;
    if (typeof lg === 'string') lg = lg.toLowerCase();
    if (!okLeague(lg) || (lg !== undefined && typeof lg !== 'string')) { warnings.push(`lookups[${index}]: unknown league "${it.league}"; using auto.`); lg = 'auto'; }
    const out = { player: it.player.trim(), league: lg ?? 'auto' };
    if (typeof it.team === 'string' && it.team) out.team = it.team;
    return out;
  };

  let list = [];
  let rawLookups = input.lookups;
  if (typeof rawLookups === 'string') { try { rawLookups = JSON.parse(rawLookups); } catch { warnings.push('Ignoring "lookups": not valid JSON.'); rawLookups = undefined; } }
  if (isObj(rawLookups)) rawLookups = [rawLookups];
  if (Array.isArray(rawLookups) && rawLookups.length) {
    if (rawLookups.length > MAX_BATCH) warnings.push(`Only the first ${MAX_BATCH} lookups are processed.`);
    rawLookups.slice(0, MAX_BATCH).forEach((item, i) => { const v = one(item, i); if (v) list.push(v); });
    if (!list.length && !errors.length) warnings.push('No usable lookups.');
  } else {
    if (rawLookups !== undefined && !Array.isArray(rawLookups)) warnings.push('Ignoring "lookups": must be an array.');
    let player = input.player;
    if (typeof player === 'number') player = String(player);
    if (typeof player === 'string' && player.trim()) list = [{ player: player.trim(), league, ...(team ? { team } : {}) }];
    else if (player !== undefined && player !== null && player !== '') errors.push(errRecord(null, 0, '"player" must be a non-empty string.'));
  }
  let demo = false;
  if (!list.length && !errors.length) { demo = true; list = DEMO_LOOKUPS.map((l) => ({ ...l })); warnings.push('No player or lookups given; running the demo lookup (Patrick Mahomes, NFL).'); }
  return { lookups: list, concurrency, warnings, errors, demo };
}
