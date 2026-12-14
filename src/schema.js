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
