import { Actor, log } from 'apify';

export const LOOKUP_EVENT = 'player-lookup';

/**
 * Charges one player-lookup for a resolved record (status !== UNKNOWN); UNKNOWN is free.
 * With a trial, a resolved lookup covered by the free trial (first 25 per Apify userId) is delivered without charging.
 * Works on the platform and locally (no pay-per-event pricing means nothing to charge). Never throws.
 * Returns { deliver, limitReached }: deliver is false only when a charge was refused.
 */
export async function chargeLookup(record, trial = null) {
  const free = { deliver: true, limitReached: false };
  if (record.status === 'UNKNOWN' || !Actor.getChargingManager().getPricingInfo().isPayPerEvent) return free;
  if (trial?.enabled && (await trial.takeFree())) return free;
  try {
    const res = await Actor.charge({ eventName: LOOKUP_EVENT });
    return { deliver: res.chargedCount > 0, limitReached: Boolean(res.eventChargeLimitReached) };
  } catch (err) {
    log.warning(`Charge failed: ${err.message}`);
    return free;
  }
}
