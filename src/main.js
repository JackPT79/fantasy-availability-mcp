import { Actor, log } from 'apify';
import { chargeLookup } from './billing.js';
import { createEspn } from './espn.js';
import { createLookup } from './lookup.js';
import { normalizeRunInput } from './schema.js';
import { startStandby } from './standby.js';
import { TRIAL_STORE, createTrial } from './trial.js';

await Actor.init();

const { lookupMany, teamInjuries } = createLookup({ espn: createEspn() });

// Hosted free trial: first 25 resolved lookups per Apify userId. Missing userId -> charge normally.
async function openTrial() {
  const userId = Actor.getEnv().userId || process.env.APIFY_USER_ID || null;
  if (!userId) return createTrial({ userId: null });
  try {
    const store = await Actor.openKeyValueStore(TRIAL_STORE);
    return createTrial({ userId, store, log });
  } catch (err) {
    log.warning(`Could not open free-trial store, charging normally: ${err.message}`);
    return createTrial({ userId: null });
  }
}
const trial = await openTrial();
const bill = (record) => chargeLookup(record, trial);

// Standby runs exit with code 0 (SUCCEEDED) when idle, aborted, or migrating, never by being killed mid-request.
const STANDBY_IDLE_MS = Number(process.env.STANDBY_IDLE_SECS || 240) * 1000;

if (process.env.APIFY_META_ORIGIN === 'STANDBY') {
  const port = Number(process.env.ACTOR_STANDBY_PORT || process.env.APIFY_CONTAINER_PORT || 4321);
  const billed = (queries, opts) => lookupMany(queries, { ...opts, onResult: (r) => bill(r) });
  let server;
  let closing = false;
  const shutdown = async (reason) => {
    if (closing) return;
    closing = true;
    log.info(`Standby shutting down: ${reason}`);
    server?.close();
    await Actor.exit({ statusMessage: `Standby stopped: ${reason}` });
  };
  Actor.on('aborting', () => shutdown('aborting'));
  Actor.on('migrating', () => shutdown('migrating'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
  server = await startStandby({
    svc: { lookupMany: billed, teamInjuries }, log, port,
    idleMs: STANDBY_IDLE_MS, onIdle: () => shutdown('idle'),
  });
} else {
  let rawInput = null;
  try {
    rawInput = await Actor.getInput();
  } catch (err) {
    log.warning(`Could not read input (${err.message}); running the demo lookup.`);
  }
  const { lookups, concurrency, warnings, errors } = normalizeRunInput(rawInput);
  for (const w of warnings) log.warning(w);
  for (const e of errors) await Actor.pushData(e);
  let resolved = 0;
  const results = await lookupMany(lookups, {
    concurrency,
    onResult: async (record) => {
      const { deliver, limitReached } = await bill(record);
      if (deliver) await Actor.pushData(record);
      resolved += record.status === 'UNKNOWN' ? 0 : 1;
      return limitReached;
    },
  });
  log.info(`Done: ${resolved}/${results.length} players resolved${errors.length ? `, ${errors.length} invalid input entries` : ''}.`);
  await Actor.exit({ statusMessage: `${resolved}/${results.length} players resolved` });
}
