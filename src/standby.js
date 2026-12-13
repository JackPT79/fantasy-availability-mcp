import { createServer } from 'node:http';
import { LEAGUE_IDS } from './espn.js';
import { MAX_BATCH, MAX_LINEUP, checkLookup, checkLookups } from './schema.js';

const MAX_BODY = 1_000_000;
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'fantasy-availability-mcp', version: '1.0.0' };
const LEAGUE_PROP = { type: 'string', enum: ['auto', ...LEAGUE_IDS], default: 'auto', description: 'nfl, nba, nhl, mlb or auto (search all four).' };
const LOOKUP_PROPS = {
  player: { type: 'string', description: 'Player name, e.g. "Patrick Mahomes". Partial and accent-insensitive.' },
  league: LEAGUE_PROP,
  team: { type: 'string', description: 'Optional team (abbreviation, city or nickname) to disambiguate common names.' },
};

const TOOLS = [
  {
    name: 'check_player_availability',
    description: 'Injury status, next game and START / MONITOR / PIVOT / SIT call for one NFL, NBA, NHL or MLB player. Billed per resolved player.',
    inputSchema: { type: 'object', properties: LOOKUP_PROPS, required: ['player'], additionalProperties: false },
  },
  {
    name: 'check_lineup_availability',
    description: `Same as check_player_availability for up to ${MAX_LINEUP} players at once. Billed per resolved player.`,
    inputSchema: {
      type: 'object',
      properties: { players: { type: 'array', maxItems: MAX_LINEUP, items: { type: 'object', properties: LOOKUP_PROPS, required: ['player'], additionalProperties: false } } },
      required: ['players'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_team_injuries',
    description: 'Current injury report rows (OUT, IR, QUESTIONABLE, etc.) for one team or a whole league. Free.',
    inputSchema: {
      type: 'object',
      properties: { league: { type: 'string', enum: LEAGUE_IDS }, team: { type: 'string', description: 'Team abbreviation, city or nickname. Omit for the whole league.' } },
      required: ['league'],
      additionalProperties: false,
    },
  },
];

const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request body too large.'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw Object.assign(new Error('Invalid JSON body.'), { status: 400, parse: true });
  }
}

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const toolResult = (data, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: Array.isArray(data) ? { results: data } : data, isError });
const toolFail = (message) => toolResult({ error: message }, true);

/** svc: { lookupMany(queries) -> records (already billed), teamInjuries({ league, team }) } */
export function createHandler(svc, log) {
  async function callTool(name, args = {}) {
    if (name === 'check_player_availability') {
      const q = checkLookup(args);
      return q.ok ? toolResult((await svc.lookupMany([q.value]))[0]) : toolFail(q.error);
    }
    if (name === 'check_lineup_availability') {
      const q = checkLookups(args.players, MAX_LINEUP);
      return q.ok ? toolResult(await svc.lookupMany(q.value)) : toolFail(q.error);
    }
    if (name === 'get_team_injuries') {
      if (!LEAGUE_IDS.includes(args.league)) return toolFail(`league must be one of ${LEAGUE_IDS.join(', ')}.`);
      return toolResult(await svc.teamInjuries(args));
    }
    return null;
  }

  async function rpc(msg) {
    const { id, method, params } = msg ?? {};
    const isNotification = id === undefined;
    if (msg?.jsonrpc !== '2.0' || typeof method !== 'string') return isNotification ? null : rpcError(id, -32600, 'Invalid Request');
    if (isNotification) return null;
    switch (method) {
      case 'initialize': {
        const protocolVersion = PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0];
        return { jsonrpc: '2.0', id, result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO } };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      case 'tools/call': {
        const result = await callTool(params?.name, params?.arguments);
        return result ? { jsonrpc: '2.0', id, result } : rpcError(id, -32602, `Unknown tool: ${params?.name}`);
      }
      default:
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  async function mcp(req, res) {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      return send(res, 200, rpcError(null, err.parse ? -32700 : -32600, err.message));
    }
    const batch = Array.isArray(body);
    const replies = (await Promise.all((batch ? body : [body]).map(rpc))).filter(Boolean);
    if (!replies.length) { res.writeHead(202); return res.end(); }
    return send(res, 200, batch ? replies : replies[0]);
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    const method = req.method;
    if (pathname === '/' && method === 'GET') {
      if (req.headers['x-apify-container-server-readiness-probe']) return send(res, 200, 'Readiness probe OK\n', 'text/plain');
      return send(res, 200, {
        name: SERVER_INFO.name, mode: 'standby', leagues: LEAGUE_IDS,
        endpoints: ['GET /availability?player=&league=&team=', 'POST /availability', 'GET /injuries?league=&team=', 'POST /mcp'],
        pricing: '$0.001 per resolved player lookup, $0 for UNKNOWN',
      });
    }
    if (pathname === '/mcp') {
      if (method === 'POST') return mcp(req, res);
      res.setHeader('allow', 'POST');
      return send(res, 405, { error: 'Use POST for MCP (Streamable HTTP, JSON responses).' });
    }
    if (pathname === '/availability' && (method === 'GET' || method === 'POST')) {
      const checked = method === 'GET'
        ? checkLookup(Object.fromEntries([...url.searchParams].filter(([k]) => ['player', 'league', 'team'].includes(k))))
        : await readBody(req).then((b) => (b.lookups !== undefined ? checkLookups(b.lookups, MAX_BATCH) : checkLookup(b)));
      if (!checked.ok) return send(res, 400, { error: checked.error });
      const single = !Array.isArray(checked.value);
      const results = await svc.lookupMany(single ? [checked.value] : checked.value);
      return send(res, 200, single ? results[0] : { results });
    }
    if (pathname === '/injuries' && method === 'GET') {
      const league = url.searchParams.get('league');
      if (!LEAGUE_IDS.includes(league)) return send(res, 400, { error: `league must be one of ${LEAGUE_IDS.join(', ')}.` });
      const injuries = await svc.teamInjuries({ league, team: url.searchParams.get('team') });
      return send(res, 200, { league, team: url.searchParams.get('team'), count: injuries.length, injuries });
    }
    return send(res, 404, { error: 'Not found.' });
  }

  return (req, res) =>
    route(req, res).catch((err) => {
      const status = err.status ?? 500;
      if (status === 500) log.exception(err, 'Request failed');
      if (!res.headersSent) send(res, status, { error: err.message });
    });
}

export function startStandby({ svc, log, port }) {
  const server = createServer(createHandler(svc, log));
  return new Promise((resolve) => server.listen(port, () => { log.info(`Standby server listening on ${port}`); resolve(server); }));
}
