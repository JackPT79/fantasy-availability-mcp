import { Actor, log } from 'apify';
import { chargeLookup } from './billing.js';
import { createEspn } from './espn.js';
import { createLookup } from './lookup.js';
import { parseActorInput } from './schema.js';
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

if (process.env.APIFY_META_ORIGIN === 'STANDBY') {
  const port = Number(process.env.ACTOR_STANDBY_PORT || process.env.APIFY_CONTAINER_PORT || 4321);
  const billed = (queries, opts) => lookupMany(queries, { ...opts, onResult: (r) => bill(r) });
  await startStandby({ svc: { lookupMany: billed, teamInjuries }, log, port });
} else {
  const parsed = parseActorInput(await Actor.getInput());
  if (!parsed.ok) await Actor.fail(`Invalid input: ${parsed.error}`);
  let resolved = 0;
  const results = await lookupMany(parsed.lookups, {
    concurrency: parsed.concurrency,
    onResult: async (record) => {
      const { deliver, limitReached } = await bill(record);
      if (deliver) await Actor.pushData(record);
      resolved += record.status === 'UNKNOWN' ? 0 : 1;
      return limitReached;
    },
  });
  log.info(`Done: ${resolved}/${results.length} players resolved.`);
  await Actor.exit();
}
