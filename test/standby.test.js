import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHandler } from '../src/standby.js';
import { makeService } from './fixtures.js';

const quietLog = { info() {}, warning() {}, exception() {} };
const charged = [];
let base;
let server;

before(async () => {
  const svc = makeService();
  const billed = async (queries, opts) => svc.lookupMany(queries, { ...opts, onResult: (r) => { if (r.status !== 'UNKNOWN') charged.push(r.playerName); } });
  server = createServer(createHandler({ lookupMany: billed, teamInjuries: svc.teamInjuries }, quietLog));
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

const call = async (path, init) => {
  const res = await fetch(base + path, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* plain text */ }
  return { status: res.status, text, json };
};
const post = (path, body) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const rpc = (method, params, id = 1) => post('/mcp', { jsonrpc: '2.0', id, method, params });

test('GET / readiness probe answers 200 "Readiness probe OK"', async () => {
  const r = await call('/', { headers: { 'x-apify-container-server-readiness-probe': '1' } });
  assert.equal(r.status, 200);
  assert.equal(r.text, 'Readiness probe OK\n');
});

test('GET / returns JSON service info', async () => {
  const r = await call('/');
  assert.equal(r.status, 200);
  assert.equal(r.json.name, 'fantasy-availability-mcp');
  assert.deepEqual(r.json.leagues, ['nfl', 'nba', 'nhl', 'mlb']);
});

test('GET /availability returns one record and bills it', async () => {
  charged.length = 0;
  const r = await call('/availability?player=Samson%20Ebukam&league=nfl&team=ATL');
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'QUESTIONABLE');
  assert.equal(r.json.recommendation, 'MONITOR');
  assert.deepEqual(charged, ['Samson Ebukam']);
});

test('GET /availability validates input', async () => {
  assert.equal((await call('/availability')).status, 400);
  assert.equal((await call('/availability?player=x&league=wnba')).status, 400);
});

test('POST /availability single and batch; UNKNOWN is not billed', async () => {
  charged.length = 0;
  const one = await post('/availability', { player: 'Paul George', league: 'nba' });
  assert.equal(one.json.recommendation, 'MONITOR');
  const batch = await post('/availability', { lookups: [{ player: 'mahomes', league: 'nfl' }, { player: 'Zzzz Nobody' }] });
  assert.equal(batch.status, 200);
  assert.deepEqual(batch.json.results.map((x) => [x.inputIndex, x.status]), [[0, 'ACTIVE'], [1, 'UNKNOWN']]);
  assert.deepEqual(charged, ['Paul George', 'Patrick Mahomes']);
});

test('POST /availability rejects bad JSON, unknown keys and oversize batches', async () => {
  assert.equal((await post('/availability', '{nope')).status, 400);
  assert.equal((await post('/availability', { player: 'x', foo: 1 })).status, 400);
  assert.equal((await post('/availability', { lookups: Array.from({ length: 101 }, () => ({ player: 'x' })) })).status, 400);
});

test('GET /injuries returns a team snapshot', async () => {
  const r = await call('/injuries?league=nfl&team=ARI');
  assert.equal(r.status, 200);
  assert.equal(r.json.count, 4);
  assert.deepEqual(r.json.injuries.map((i) => i.status).sort(), ['DOUBTFUL', 'IR', 'PUP', 'SUSPENDED']);
  assert.equal((await call('/injuries?league=wnba')).status, 400);
});

test('unknown route is 404', async () => {
  assert.equal((await call('/nope')).status, 404);
});

test('MCP initialize negotiates protocol and advertises tools', async () => {
  const r = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(r.json.result.protocolVersion, '2025-03-26');
  assert.deepEqual(Object.keys(r.json.result.capabilities), ['tools']);
  assert.equal(r.json.result.serverInfo.name, 'fantasy-availability-mcp');
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' })).json.result.protocolVersion, '2025-06-18');
});

test('MCP notifications/initialized gets 202 with no body', async () => {
  const r = await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(r.status, 202);
  assert.equal(r.text, '');
});

test('MCP tools/list exposes the three tools with object input schemas', async () => {
  const { tools } = (await rpc('tools/list')).json.result;
  assert.deepEqual(tools.map((t) => t.name), ['check_player_availability', 'check_lineup_availability', 'get_team_injuries']);
  for (const t of tools) assert.equal(t.inputSchema.type, 'object');
});

test('MCP tools/call check_player_availability returns structured start/sit data', async () => {
  charged.length = 0;
  const { result } = (await rpc('tools/call', { name: 'check_player_availability', arguments: { player: 'Samson Ebukam', league: 'nfl' } })).json;
  assert.equal(result.isError, false);
  assert.equal(result.structuredContent.recommendation, 'MONITOR');
  assert.equal(JSON.parse(result.content[0].text).playerName, 'Samson Ebukam');
  assert.deepEqual(charged, ['Samson Ebukam']);
});

test('MCP tools/call check_lineup_availability handles a lineup and enforces 25 max', async () => {
  const lineup = await rpc('tools/call', { name: 'check_lineup_availability', arguments: { players: [{ player: 'mahomes' }, { player: 'Paul George' }, { player: 'Zzzz' }] } });
  assert.deepEqual(lineup.json.result.structuredContent.results.map((x) => x.recommendation), ['START', 'MONITOR', 'UNKNOWN']);
  const tooMany = await rpc('tools/call', { name: 'check_lineup_availability', arguments: { players: Array.from({ length: 26 }, () => ({ player: 'x' })) } });
  assert.equal(tooMany.json.result.isError, true);
});

test('MCP tools/call get_team_injuries and tool errors', async () => {
  const inj = await rpc('tools/call', { name: 'get_team_injuries', arguments: { league: 'nfl', team: 'KC' } });
  assert.equal(inj.json.result.structuredContent.results[0].playerName, 'Omarr Norman-Lott');
  assert.equal((await rpc('tools/call', { name: 'get_team_injuries', arguments: { league: 'x' } })).json.result.isError, true);
  assert.equal((await rpc('tools/call', { name: 'check_player_availability', arguments: {} })).json.result.isError, true);
  assert.equal((await rpc('tools/call', { name: 'nope', arguments: {} })).json.error.code, -32602);
});

test('MCP protocol errors: ping, unknown method, parse error, batch, GET not allowed', async () => {
  assert.deepEqual((await rpc('ping')).json.result, {});
  assert.equal((await rpc('resources/list')).json.error.code, -32601);
  assert.equal((await post('/mcp', '{bad')).json.error.code, -32700);
  const batch = await post('/mcp', [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]);
  assert.equal(batch.json.length, 2);
  const get = await call('/mcp');
  assert.equal(get.status, 405);
});
