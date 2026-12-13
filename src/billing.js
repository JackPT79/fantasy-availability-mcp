import { Actor, log } from 'apify';

export const LOOKUP_EVENT = 'player-lookup';

/**
 * Charges one player-lookup for a resolved record (status !== UNKNOWN); UNKNOWN is free.
 * Works on the platform and locally (no pay-per-event pricing means nothing to charge). Never throws.
 * Returns { deliver, limitReached }: deliver is false only when a charge was refused.
 */
export async function chargeLookup(record) {
  const free = { deliver: true, limitReached: false };
  if (record.status === 'UNKNOWN' || !Actor.getChargingManager().getPricingInfo().isPayPerEvent) return free;
  try {
    const res = await Actor.charge({ eventName: LOOKUP_EVENT });
    return { deliver: res.chargedCount > 0, limitReached: Boolean(res.eventChargeLimitReached) };
  } catch (err) {
    log.warning(`Charge failed: ${err.message}`);
    return free;
  }
}
