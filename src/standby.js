import { createServer } from 'node:http';
import { LEAGUE_IDS } from './espn.js';
import { SERVER_INFO, createRpc, rpcError } from './mcp.js';
import { lineupEnvelope } from './recheck.js';
import { MAX_BATCH, checkLookup, checkLookups } from './schema.js';

const MAX_BODY = 1_000_000;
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

/** svc: { lookupMany(queries) -> records (already billed), teamInjuries({ league, team }) } */
export function createHandler(svc, log) {
  const rpc = createRpc(svc);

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
        name: SERVER_INFO.name, version: SERVER_INFO.version, mode: 'standby', leagues: LEAGUE_IDS,
        endpoints: ['GET /availability?player=&league=&team=', 'POST /availability', 'GET /injuries?league=&team=', 'POST /mcp'],
        pricing: 'First 25 resolved lookups per Apify account free, then $0.01 per resolved player lookup; $0 for UNKNOWN and get_team_injuries',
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
      return send(res, 200, single ? results[0] : lineupEnvelope(results));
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

/**
 * Starts the Standby server. When idleMs is set and no (non-probe) request is in flight for idleMs,
 * onIdle() is called once so the caller can exit cleanly (run ends SUCCEEDED instead of being killed).
 */
export function startStandby({ svc, log, port, idleMs = 0, onIdle = () => {} }) {
  const handler = createHandler(svc, log);
  let inflight = 0;
  let lastActivity = Date.now();
  const server = createServer((req, res) => {
    if (!req.headers['x-apify-container-server-readiness-probe']) {
      inflight += 1;
      lastActivity = Date.now();
      res.on('close', () => { inflight -= 1; lastActivity = Date.now(); });
    }
    handler(req, res);
  });
  if (idleMs > 0) {
    const timer = setInterval(() => {
      if (inflight === 0 && Date.now() - lastActivity >= idleMs) { clearInterval(timer); onIdle(); }
    }, Math.max(50, Math.min(1000, idleMs / 4)));
    server.on('close', () => clearInterval(timer));
  }
  return new Promise((resolve) => server.listen(port, () => { log.info(`Standby server listening on ${port}`); resolve(server); }));
}
