import { RidniaError } from './errors.ts';

/** Earliest and latest year a date can mean. */
export interface YearRange {
  min: number;
  max: number;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAY = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const HELP =
  'Use 1932, 1932-05, 1932-05-12, ~1932 (about), "before 1932", "after 1932", 1930..1935, or "julian 1890-05-12" for the old calendar. Put anything vaguer in a note.';

function isRealDay(s: string): boolean {
  const m = DAY.exec(s);
  if (!m) return false;
  const month = Number(m[2] ?? 1);
  const day = Number(m[3] ?? 1);
  const d = new Date(0);
  d.setUTCFullYear(Number(m[1]), month - 1, day);
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** Bring a typed date to its canonical spelling, or return undefined if it is not one we understand. */
export function tryNormalizeDate(input: string): string | undefined {
  const s = input
    .trim()
    .replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g, (_, d: string, m: string, y: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);
  if (isRealDay(s)) return s;

  const julian = /^julian (\S+)$/i.exec(s)?.[1];
  // 29 February 1900 existed in the Julian calendar only.
  if (julian && (isRealDay(julian) || /^\d\d00-02-29$/.test(julian))) return `julian ${julian}`;

  const range = /^(\S+)\s*(?:\.\.|–|—)\s*(\S+)$/.exec(s) ?? /^(\d{4})\s*-\s*(\d{4})$/.exec(s);
  if (range && isRealDay(range[1]!) && isRealDay(range[2]!)) return `${range[1]}..${range[2]}`;

  const prefixed = /^(~|about|circa|ca\.?|c\.|before|<|after|>)\s*(\S+)$/i.exec(s);
  if (prefixed && isRealDay(prefixed[2]!)) {
    const p = prefixed[1]!.toLowerCase();
    if (p === 'before' || p === '<') return `before ${prefixed[2]}`;
    if (p === 'after' || p === '>') return `after ${prefixed[2]}`;
    return `~${prefixed[2]}`;
  }
  return undefined;
}

export function normalizeDate(input: string, field: string): string {
  // "died: unknown" records a death whose date nobody remembers.
  if (field === 'died' && /^(unknown|yes|y)$/i.test(input.trim())) return 'unknown';
  const date = tryNormalizeDate(input);
  if (date === undefined) throw new RidniaError(`Cannot read ${field} date "${input}". ${HELP}`);
  return date;
}

/** Year bounds of a date. Open ends are infinite; "about" allows five years either way. */
export function yearRange(date: string | undefined): YearRange | undefined {
  if (date === undefined) return undefined;
  const years = [...date.matchAll(/(?<!\d)\d{4}(?!\d)/g)].map((m) => Number(m[0]));
  if (years.length === 0) return undefined;
  const [min, max] = [years.reduce((a, b) => Math.min(a, b)), years.reduce((a, b) => Math.max(a, b))];
  if (tryNormalizeDate(date) !== date) return { min: min - 5, max: max + 5 }; // Wording we do not know: only trust the years roughly.
  if (date.startsWith('~')) return { min: min - 5, max: max + 5 };
  if (date.startsWith('before')) return { min: -Infinity, max };
  if (date.startsWith('after')) return { min, max: Infinity };
  return { min, max };
}

/** "ABT 12 MAY 1932" becomes "~1932-05-12". Dates that have no such spelling are returned as they are. */
export function dateFromGedcom(value: string): string {
  const day = (s: string) => {
    const m = /^(?:(\d{1,2}) )?(?:([A-Z]{3}) )?(\d{3,4})$/.exec(s.trim());
    if (!m || (m[1] && !m[2]) || (m[2] && !MONTHS.includes(m[2]))) return undefined;
    return [m[3]!.padStart(4, '0'), m[2] && String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0'), m[1]?.padStart(2, '0')].filter(Boolean).join('-');
  };
  const raw = value.trim();
  const s = raw.toUpperCase().replaceAll(/\s+/g, ' ').replace(/^(@#DGREGORIAN@|GREGORIAN) /, '');
  const julian = /^(?:@#DJULIAN@|JULIAN) (.+)$/.exec(s);
  const between = /^(?:BET (.+) AND|FROM (.+) TO) (.+)$/.exec(s);
  const simple = /^(?:(ABT|EST|CAL|BEF|AFT)\.? )?(.+)$/.exec(s);
  let result: string | undefined;
  if (julian) {
    const d = day(julian[1]!);
    if (d) result = `julian ${d}`;
  } else if (between) {
    const [a, b] = [day(between[1] ?? between[2]!), day(between[3]!)];
    if (a && b) result = `${a}..${b}`;
  } else if (simple) {
    const d = day(simple[2]!);
    if (d) result = simple[1] === 'BEF' ? `before ${d}` : simple[1] === 'AFT' ? `after ${d}` : simple[1] ? `~${d}` : d;
  }
  return (result && tryNormalizeDate(result)) ?? raw.replace(/^\((.*)\)$/, '$1');
}

/** The GEDCOM spelling of a canonical date. */
export function dateToGedcom(date: string, v7: boolean): string {
  const day = (s: string) => {
    const [y, m, d] = s.split('-');
    return [d && String(Number(d)), m && MONTHS[Number(m) - 1], y].filter(Boolean).join(' ');
  };
  if (date.includes('..')) return `BET ${date.split('..').map(day).join(' AND ')}`;
  if (date.startsWith('julian ')) return `${v7 ? 'JULIAN' : '@#DJULIAN@'} ${day(date.slice(7))}`;
  if (date.startsWith('~')) return `ABT ${day(date.slice(1))}`;
  if (date.startsWith('before ')) return `BEF ${day(date.slice(7))}`;
  if (date.startsWith('after ')) return `AFT ${day(date.slice(6))}`;
  return day(date);
}
