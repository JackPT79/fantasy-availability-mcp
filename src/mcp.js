import { LEAGUE_IDS } from './espn.js';
import { lineupEnvelope } from './recheck.js';
import { MAX_LINEUP, checkLookup, checkLookups } from './schema.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'fantasy-availability-mcp', version: '1.3.1' };
const LEAGUE_PROP = { type: 'string', enum: ['auto', ...LEAGUE_IDS], default: 'auto', description: 'nfl, nba, nhl, mlb or auto (search all four).' };
const LOOKUP_PROPS = {
  player: { type: 'string', description: 'Player name, e.g. "Patrick Mahomes". Partial and accent-insensitive.' },
  league: LEAGUE_PROP,
  team: { type: 'string', description: 'Optional team (abbreviation, city or nickname) to disambiguate common names.' },
};

export const TOOLS = [
  {
    name: 'check_player_availability',
    description: 'Injury status, next game and START / MONITOR / PIVOT / SIT call for one NFL, NBA, NHL or MLB player. MONITOR / PIVOT results include recheckAfter (ISO UTC) and recheckReason: when the league pre-game inactives/lineups land, so you check back once instead of polling. Billed per resolved player.',
    inputSchema: { type: 'object', properties: LOOKUP_PROPS, required: ['player'], additionalProperties: false },
  },
  {
    name: 'check_lineup_availability',
    description: `Same as check_player_availability for up to ${MAX_LINEUP} players at once. Returns { results, earliestRecheckAfter }: the single earliest recheckAfter across the lineup (null if none). Billed per resolved player.`,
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

export const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const toolResult = (data, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: Array.isArray(data) ? { results: data } : data, isError });
const toolFail = (message) => toolResult({ error: message }, true);

/**
 * Transport-agnostic MCP JSON-RPC dispatcher shared by Standby HTTP (POST /mcp) and local stdio.
 * svc: { lookupMany(queries) -> records, teamInjuries({ league, team }) }
 * Returns the response object, or null when no response must be sent (notifications).
 */
export function createRpc(svc) {
  async function callTool(name, args = {}) {
    if (name === 'check_player_availability') {
      const q = checkLookup(args);
      return q.ok ? toolResult((await svc.lookupMany([q.value]))[0]) : toolFail(q.error);
    }
    if (name === 'check_lineup_availability') {
      const q = checkLookups(args.players, MAX_LINEUP);
      return q.ok ? toolResult(lineupEnvelope(await svc.lookupMany(q.value))) : toolFail(q.error);
    }
    if (name === 'get_team_injuries') {
      if (!LEAGUE_IDS.includes(args.league)) return toolFail(`league must be one of ${LEAGUE_IDS.join(', ')}.`);
      return toolResult(await svc.teamInjuries(args));
    }
    return null;
  }

  return async function rpc(msg) {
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
  };
}
