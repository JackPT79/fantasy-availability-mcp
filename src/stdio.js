#!/usr/bin/env node
// Local MCP stdio transport: newline-delimited JSON-RPC 2.0 on stdin -> stdout.
// Never imports the Apify SDK: no token needed, no billing, and stdout carries only JSON-RPC messages.
import { createEspn } from './espn.js';
import { createLookup } from './lookup.js';
import { SERVER_INFO, createRpc, rpcError } from './mcp.js';

const log = (...parts) => process.stderr.write(`[${SERVER_INFO.name}] ${parts.join(' ')}\n`);
const write = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);

const lookup = createLookup({ espn: createEspn() });
const rpc = createRpc({ lookupMany: (queries) => lookup.lookupMany(queries), teamInjuries: lookup.teamInjuries });

async function handle(msg) {
  try {
    return await rpc(msg);
  } catch (err) {
    log('request failed:', err?.stack ?? err);
    return msg?.id === undefined ? null : rpcError(msg.id, -32603, 'Internal error');
  }
}

async function handleLine(line) {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return write(rpcError(null, -32700, 'Parse error'));
  }
  if (Array.isArray(msg)) {
    if (!msg.length) return write(rpcError(null, -32600, 'Invalid Request'));
    for (const reply of (await Promise.all(msg.map(handle))).filter(Boolean)) write(reply);
    return;
  }
  const reply = await handle(msg);
  if (reply) write(reply);
}

// Lines are processed in order so responses follow request order.
let queue = Promise.resolve();
let buffer = '';
const enqueue = (line) => { queue = queue.then(() => handleLine(line)).catch((err) => log('fatal:', err?.stack ?? err)); };

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split('\n');
  buffer = lines.pop();
  lines.forEach(enqueue);
});
process.stdin.on('end', () => {
  if (buffer) enqueue(buffer);
  queue.then(() => process.exit(0));
});
process.stdin.on('error', (err) => { log('stdin error:', err.message); process.exit(1); });
