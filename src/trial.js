export const TRIAL_STORE = 'fantasy-availability-trial';
export const TRIAL_LIMIT = 25;
export const trialKey = (userId) => `trial-${userId}`;

/**
 * Hosted free trial: the first TRIAL_LIMIT resolved (otherwise charged) lookups per Apify userId are free.
 * store: { getValue(key), setValue(key, value) } (a named KV store). userId missing -> no trial, charge normally.
 * Counter updates are serialized through one promise chain, and the count is cached in memory after the first read.
 */
export function createTrial({ userId, store, limit = TRIAL_LIMIT, log = console }) {
  if (!userId || !store) return { enabled: false, takeFree: async () => false };
  const key = trialKey(userId);
  let used = null;
  let chain = Promise.resolve();

  async function claim() {
    try {
      if (used === null) {
        const saved = await store.getValue(key);
        used = Number.isInteger(saved?.used) ? saved.used : 0;
      }
      if (used >= limit) return false;
      used += 1;
      await store.setValue(key, { used, limit, updatedAt: new Date().toISOString() });
      return true;
    } catch (err) {
      log.warning?.(`Free-trial check failed, charging normally: ${err.message}`);
      return false;
    }
  }

  return {
    enabled: true,
    /** True when this resolved lookup is covered by the free trial (and counted). Serialized. */
    takeFree() {
      const next = chain.then(claim);
      chain = next.catch(() => {});
      return next;
    },
  };
}
