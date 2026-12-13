export const STATUSES = ['ACTIVE', 'QUESTIONABLE', 'DOUBTFUL', 'OUT', 'IR', 'PUP', 'SUSPENDED', 'DAY_TO_DAY', 'UNKNOWN'];

const RULES = [
  [/doubtful/, 'DOUBTFUL'],
  [/questionable/, 'QUESTIONABLE'],
  [/day.?to.?day|\bgtd\b/, 'DAY_TO_DAY'],
  [/suspen/, 'SUSPENDED'],
  [/\bpup\b|physically unable/, 'PUP'],
  [/injured reserve|\bir\b|reserve/, 'IR'],
  [/\bout\b|inactive/, 'OUT'],
  [/active|probable|healthy/, 'ACTIVE'],
];

/** Maps an ESPN injury status string (e.g. "Injured Reserve", "Day-To-Day") to our enum. */
export function mapStatus(raw) {
  const s = String(raw ?? '').toLowerCase();
  return RULES.find(([re]) => re.test(s))?.[1] ?? 'UNKNOWN';
}

const SIT_STATUSES = new Set(['OUT', 'IR', 'PUP', 'SUSPENDED']);

/**
 * Start/sit layer. nextGame null + scheduleOk means no game in the lookahead window (bye/offseason).
 * scheduleOk false means the schedule fetch failed, so we judge on injury status alone.
 */
export function decide({ status, nextGame, scheduleOk = true }) {
  if (status === 'UNKNOWN') return { recommendation: 'UNKNOWN', reason: 'No usable status.' };
  if (SIT_STATUSES.has(status)) return { recommendation: 'SIT', reason: `Listed ${status}.` };
  if (scheduleOk && !nextGame) return { recommendation: 'SIT', reason: 'No game scheduled in the lookahead window (bye or offseason).' };
  const game = nextGame ? '' : ' Schedule unavailable.';
  if (status === 'DOUBTFUL') return { recommendation: 'PIVOT', reason: `Doubtful, unlikely to play. Line up a backup.${game}` };
  if (status === 'QUESTIONABLE' || status === 'DAY_TO_DAY') {
    return { recommendation: 'MONITOR', reason: `${status === 'DAY_TO_DAY' ? 'Day-to-day' : 'Questionable'}. Check pre-game actives before lock.${game}` };
  }
  return { recommendation: 'START', reason: `Healthy with a game ${nextGame?.gameStatus === 'in_progress' ? 'in progress' : 'coming up'}.${game}` };
}
