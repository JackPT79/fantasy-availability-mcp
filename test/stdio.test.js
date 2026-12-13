import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRpc } from '../src/mcp.js';
import { makeService } from './fixtures.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const stdioPath = fileURLToPath(new URL('../src/stdio.js', import.meta.url));
const stubPath = fileURLToPath(new URL('./espn-stub.mjs', import.meta.url));

/** Spawns the real stdio server without APIFY_TOKEN, sends lines, closes stdin, resolves on exit. */
function runStdio(lines, { stub = true } = {}) {
  const env = { ...process.env };
  delete env.APIFY_TOKEN;
  const args = stub ? ['--import', stubPath, stdioPath] : [stdioPath];
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdin.end(lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  return new Promise((resolve) => child.on('close', (code) => {
    const outLines = stdout.split('\n').filter((l) => l.length);
    resolve({ code, stdout, stderr, outLines, replies: outLines.map((l) => JSON.parse(l)) });
  }));
}
const req = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const byId = (replies, id) => replies.find((r) => r.id === id);

test('stdio: the stdio import graph never loads the apify package', () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.notEqual(m[1], 'apify', `${file} imports apify`);
      if (m[1].startsWith('.')) walk(new URL(m[1], `file:///x/${file}`).pathname.slice(3));
    }
  };
  walk('src/stdio.js');
  assert.ok(seen.has('src/mcp.js') && seen.has('src/lookup.js'));
});

test('stdio: bin is executable and has a node shebang', () => {
  assert.match(readFileSync(stdioPath, 'utf8'), /^#!\/usr\/bin\/env node\n/);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.bin['fantasy-availability-mcp'], './src/stdio.js');
  assert.equal(pkg.scripts.mcp, 'node src/stdio.js');
});

test('stdio: initialize, notifications/initialized (silent), ping, tools/list', async () => {
  const r = await runStdio([
    req(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } }),
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    req(2, 'ping'),
    req(3, 'tools/list'),
  ]);
  assert.equal(r.code, 0);
  assert.equal(r.replies.length, 3, 'notification must not produce a response');
  assert.equal(byId(r.replies, 1).result.protocolVersion, '2025-03-26');
  assert.equal(byId(r.replies, 1).result.serverInfo.name, 'fantasy-availability-mcp');
  assert.deepEqual(byId(r.replies, 2).result, {});
  assert.deepEqual(byId(r.replies, 3).result.tools.map((t) => t.name), ['check_player_availability', 'check_lineup_availability', 'get_team_injuries']);
});

test('stdio: tools/call runs all three tools against the shared decision engine', async () => {
  const r = await runStdio([
    req(1, 'tools/call', { name: 'check_player_availability', arguments: { player: 'Samson Ebukam', league: 'nfl' } }),
    req(2, 'tools/call', { name: 'check_lineup_availability', arguments: { players: [{ player: 'mahomes' }, { player: 'Paul George' }, { player: 'Zzzz Nobody' }] } }),
    req(3, 'tools/call', { name: 'get_team_injuries', arguments: { league: 'nfl', team: 'KC' } }),
  ]);
  assert.equal(r.code, 0);
  const one = byId(r.replies, 1).result;
  assert.equal(one.isError, false);
  assert.equal(one.structuredContent.playerName, 'Samson Ebukam');
  assert.equal(one.structuredContent.status, 'QUESTIONABLE');
  assert.equal(one.structuredContent.recommendation, 'MONITOR');
  assert.deepEqual(byId(r.replies, 2).result.structuredContent.results.map((x) => x.recommendation), ['START', 'MONITOR', 'UNKNOWN']);
  assert.equal(byId(r.replies, 3).result.structuredContent.results[0].playerName, 'Omarr Norman-Lott');
});

test('stdio: stdio and Standby share identical tool definitions and results', async () => {
  const svc = makeService();
  const rpc = createRpc(svc);
  const direct = await rpc(req(3, 'tools/list'));
  const call = req(4, 'tools/call', { name: 'check_player_availability', arguments: { player: 'Samson Ebukam', league: 'nfl' } });
  const directCall = await rpc(call);
  const r = await runStdio([req(3, 'tools/list'), call]);
  assert.deepEqual(byId(r.replies, 3), direct);
  const strip = (x) => ({ ...x, result: { ...x.result, structuredContent: { ...x.result.structuredContent, checkedAt: null } , content: null } });
  assert.deepEqual(strip(byId(r.replies, 4)), strip(directCall));
});

test('stdio: protocol errors -32700 parse, -32601 unknown method, -32602 unknown tool, -32600 invalid', async () => {
  const r = await runStdio(['{bad json', req(1, 'resources/list'), req(2, 'tools/call', { name: 'nope', arguments: {} }), { id: 3, method: 'ping' }, '', '   ']);
  assert.equal(r.code, 0);
  assert.equal(r.replies.length, 4);
  assert.deepEqual(r.replies[0], { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  assert.equal(byId(r.replies, 1).error.code, -32601);
  assert.equal(byId(r.replies, 2).error.code, -32602);
  assert.equal(byId(r.replies, 3).error.code, -32600);
});

test('stdio: tool input errors are returned as isError results, not crashes', async () => {
  const r = await runStdio([
    req(1, 'tools/call', { name: 'check_player_availability', arguments: {} }),
    req(2, 'tools/call', { name: 'get_team_injuries', arguments: { league: 'wnba' } }),
  ]);
  assert.equal(r.code, 0);
  assert.equal(byId(r.replies, 1).result.isError, true);
  assert.equal(byId(r.replies, 2).result.isError, true);
});

test('stdio: final line without trailing newline is handled, clean exit 0 on EOF', async () => {
  const env = { ...process.env };
  delete env.APIFY_TOKEN;
  const child = spawn(process.execPath, ['--import', stubPath, stdioPath], { cwd: root, env });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stdin.end(JSON.stringify(req(9, 'ping')));
  const code = await new Promise((res) => child.on('close', res));
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out.trim()), { jsonrpc: '2.0', id: 9, result: {} });
});

test('stdio: stdout carries only JSON-RPC 2.0 lines (no SDK or log pollution), works with APIFY_TOKEN unset', async () => {
  const r = await runStdio([
    req(1, 'initialize', { protocolVersion: '2025-06-18' }),
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    req(2, 'tools/list'),
    req(3, 'tools/call', { name: 'check_player_availability', arguments: { player: 'Patrick Mahomes', league: 'nfl' } }),
    'garbage',
  ]);
  assert.equal(r.code, 0);
  assert.equal(r.stderr, '');
  for (const line of r.outLines) {
    const msg = JSON.parse(line);
    assert.equal(msg.jsonrpc, '2.0');
    assert.ok('id' in msg && ('result' in msg || 'error' in msg));
  }
  assert.equal(byId(r.replies, 3).result.structuredContent.playerName, 'Patrick Mahomes');
});
