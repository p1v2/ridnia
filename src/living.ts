import type { YearRange } from './dates.ts';

/** What is known about somebody, for judging whether they may be alive. */
export interface Trace {
  id: string;
  dead: boolean;
  sex?: 'm' | 'f';
  birth?: YearRange;
  death?: YearRange;
  /** Years of weddings and the like. */
  married: number[];
  parents: string[];
  children: string[];
  partners: string[];
}

/** Nobody is taken for dead before this age without a word about their death. */
const OLDEST = 110;

/**
 * Everyone who may be alive. When a birth year is missing, relatives set the latest one possible: a parent is about a generation
 * older than a child, a widow at most fifty years younger than her husband. In doubt a person counts as living.
 */
export function findLiving(people: Trace[], thisYear: number): Set<string> {
  const byId = new Map(people.map((p) => [p.id, p]));
  const latest = new Map<string, number>();
  const isKnown = (p: Trace) => p.birth !== undefined && Number.isFinite(p.birth.max);
  const queue: string[] = [];
  const atMost = (id: string, year: number) => {
    const p = byId.get(id);
    // The floor stops a tree in which somebody is their own ancestor from going round forever.
    if (!p || isKnown(p) || year >= latest.get(id)! || year < 0) return;
    latest.set(id, year);
    queue.push(id);
  };

  for (const p of people) latest.set(p.id, isKnown(p) ? Math.min(p.birth!.max, thisYear) : thisYear);
  for (const p of people) queue.push(p.id);
  for (const p of people) for (const year of p.married) atMost(p.id, year - 14);
  for (const id of queue) {
    const p = byId.get(id)!;
    const born = latest.get(id)!;
    p.parents.forEach((x) => atMost(x, born - 20));
    p.partners.forEach((x) => atMost(x, born + 50));
    p.children.forEach((x) => atMost(x, Math.min(born + (p.sex === 'f' ? 60 : 90), p.death ? p.death.max + 1 : Infinity)));
  }
  return new Set(people.filter((p) => !p.dead && latest.get(p.id)! >= thisYear - OLDEST).map((p) => p.id));
}
