const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);

export const normalizeName = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const tokens = (s) => normalizeName(s).split(' ').filter((t) => t && !SUFFIXES.has(t));

/** 3 exact, 2 every query token matches a name token (initials allowed), 1 substring, 0 none. */
export function nameScore(query, name) {
  const q = tokens(query);
  const n = tokens(name);
  if (!q.length || !n.length) return 0;
  if (q.join(' ') === n.join(' ')) return 3;
  const hit = (qt) => n.some((nt) => nt === qt || (qt.length === 1 && nt.startsWith(qt)));
  if (q.every(hit)) return 2;
  return n.join(' ').includes(q.join(' ')) ? 1 : 0;
}

/** True when q names the team by abbreviation, city, nickname or full name. */
export function teamMatches(team, q) {
  const needle = normalizeName(q);
  if (!needle) return true;
  if (!team) return false;
  const names = [team.abbr, team.name, team.location, team.displayName].map(normalizeName).filter(Boolean);
  return names.some((n) => n === needle) || normalizeName(team.displayName).includes(needle);
}
