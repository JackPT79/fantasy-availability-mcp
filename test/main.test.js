import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withDemoLookups, parseActorInput, DEMO_LOOKUPS } from '../src/schema.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const mainPath = fileURLToPath(new URL('../src/main.js', import.meta.url));
const stubPath = fileURLToPath(new URL('./espn-stub.mjs', import.meta.url));

/** Spawns the real src/main.js against a temp local storage dir and the offline ESPN stub. */
function spawnMain({ input, env = {} }) {
  const dir = mkdtempSync(join(tmpdir(), 'fam-'));
  mkdirSync(join(dir, 'key_value_stores', 'default'), { recursive: true });
  if (input !== undefined) writeFileSync(join(dir, 'key_value_stores', 'default', 'INPUT.json'), JSON.stringify(input));
  const childEnv = { ...process.env, CRAWLEE_STORAGE_DIR: dir, APIFY_HEADLESS: '1', ...env };
  delete childEnv.APIFY_TOKEN;
  const child = spawn(process.execPath, ['--import', stubPath, mainPath], { cwd: root, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const exited = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, out })));
  return { child, dir, exited };
}
const datasetItems = (dir) => {
  const d = join(dir, 'datasets', 'default');
  return readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(d, f), 'utf8')));
};

test('withDemoLookups: only fills in when there is no player and no lookups', () => {
  assert.deepEqual(withDemoLookups(undefined).lookups, DEMO_LOOKUPS);
  assert.deepEqual(withDemoLookups({ concurrency: 2 }).lookups, DEMO_LOOKUPS);
  assert.equal(withDemoLookups({ player: 'A B' }).lookups, undefined);
  assert.equal(withDemoLookups({ lookups: [{ player: 'A B' }] }).lookups.length, 1);
  assert.equal(parseActorInput(withDemoLookups({})).ok, true);
});

test('normal run: one lookup pushes a dataset record and exits 0', async () => {
  const { dir, exited } = spawnMain({ input: { player: 'Patrick Mahomes', league: 'nfl' } });
  const { code, out } = await exited;
  assert.equal(code, 0, out);
  const items = datasetItems(dir);
  assert.equal(items.length, 1);
  assert.equal(items[0].query, 'Patrick Mahomes');
});

test('normal run: no input at all runs the demo lookup and exits 0', async () => {
  const { dir, exited } = spawnMain({});
  const { code, out } = await exited;
  assert.equal(code, 0, out);
  assert.equal(datasetItems(dir).length, 1);
});

test('normal run: invalid input degrades gracefully and still exits 0', async () => {
  const { dir, exited } = spawnMain({ input: { league: 'cricket', player: 'X Y', bogus: 1 } });
  const { code, out } = await exited;
  assert.equal(code, 0, out);
  assert.equal(datasetItems(dir).length, 1);
});

test('normal run: unusable lookups push an UNKNOWN error record and exit 0', async () => {
  const { dir, exited } = spawnMain({ input: { lookups: [{ player: 'Patrick Mahomes', league: 'nfl' }, { league: 'nfl' }, 42] } });
  const { code, out } = await exited;
  assert.equal(code, 0, out);
  const items = datasetItems(dir);
  assert.equal(items.length, 3);
  assert.equal(items.filter((i) => i.status === 'UNKNOWN' && i.error).length, 2);
});

test('normal run: the exact prefill input from input_schema.json succeeds with a non-empty dataset', async () => {
  const schema = JSON.parse(readFileSync(new URL('../.actor/input_schema.json', import.meta.url), 'utf8'));
  const prefill = {};
  for (const [k, p] of Object.entries(schema.properties)) {
    if ('prefill' in p) prefill[k] = p.prefill; else if ('default' in p) prefill[k] = p.default;
  }
  assert.deepEqual(Object.keys(prefill).sort(), ['concurrency', 'league', 'lookups']);
  const { dir, exited } = spawnMain({ input: prefill });
  const { code, out } = await exited;
  assert.equal(code, 0, out);
  assert.equal(datasetItems(dir).length, 3);
});

test('input schema: every field has title, description, editor and an example or prefill/default; no secret fields', () => {
  const schema = JSON.parse(readFileSync(new URL('../.actor/input_schema.json', import.meta.url), 'utf8'));
  for (const [k, p] of Object.entries(schema.properties)) {
    for (const f of ['title', 'description', 'editor']) assert.ok(p[f], `${k} missing ${f}`);
    assert.ok('example' in p || 'prefill' in p || 'default' in p, `${k} missing example/prefill`);
    assert.ok(!/token|key|secret|password/i.test(k) || p.isSecret === true, `${k} should be isSecret`);
  }
});

test('standby: exits 0 on its own after the idle timeout', async () => {
  const { exited } = spawnMain({ env: { APIFY_META_ORIGIN: 'STANDBY', ACTOR_STANDBY_PORT: '0', STANDBY_IDLE_SECS: '1' } });
  const { code, signal, out } = await exited;
  assert.equal(signal, null, out);
  assert.equal(code, 0, out);
  assert.match(out, /idle/);
});

test('standby: SIGTERM exits 0 (graceful), not killed', async () => {
  const { child, exited } = spawnMain({ env: { APIFY_META_ORIGIN: 'STANDBY', ACTOR_STANDBY_PORT: '0', STANDBY_IDLE_SECS: '600' } });
  await new Promise((r) => setTimeout(r, 1500));
  child.kill('SIGTERM');
  const { code, signal, out } = await exited;
  assert.equal(signal, null, out);
  assert.equal(code, 0, out);
});
