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

test('normal run: invalid input fails with a non-zero exit', async () => {
  const { exited } = spawnMain({ input: { league: 'cricket', player: 'X Y' } });
  assert.notEqual((await exited).code, 0);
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
