import { Actor, log } from 'apify';
import { chargeLookup } from './billing.js';
import { createEspn } from './espn.js';
import { createLookup } from './lookup.js';
import { parseActorInput } from './schema.js';
import { startStandby } from './standby.js';

await Actor.init();

const { lookupMany, teamInjuries } = createLookup({ espn: createEspn() });

if (process.env.APIFY_META_ORIGIN === 'STANDBY') {
  const port = Number(process.env.ACTOR_STANDBY_PORT || process.env.APIFY_CONTAINER_PORT || 4321);
  const billed = (queries, opts) => lookupMany(queries, { ...opts, onResult: (r) => chargeLookup(r) });
  await startStandby({ svc: { lookupMany: billed, teamInjuries }, log, port });
} else {
  const parsed = parseActorInput(await Actor.getInput());
  if (!parsed.ok) await Actor.fail(`Invalid input: ${parsed.error}`);
  let resolved = 0;
  const results = await lookupMany(parsed.lookups, {
    concurrency: parsed.concurrency,
    onResult: async (record) => {
      const { deliver, limitReached } = await chargeLookup(record);
      if (deliver) await Actor.pushData(record);
      resolved += record.status === 'UNKNOWN' ? 0 : 1;
      return limitReached;
    },
  });
  log.info(`Done: ${resolved}/${results.length} players resolved.`);
  await Actor.exit();
}
