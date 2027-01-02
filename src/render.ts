import type { Relative, Tree } from './tree.ts';

export interface PersonView extends Relative {
  [fact: string]: unknown;
  /** What this person is to the user: "great-aunt", or a path such as wife.father when there is no word for it. */
  relationToMe?: string;
  parents: Relative[];
  partners: Relative[];
  children: Relative[];
  siblings: Relative[];
  /** What is recorded but not told, because the person may be alive. */
  hidden?: string[];
  /** Adoptive, foster and other parents, when the file has them next to the birth family. */
  otherParents?: (Relative & { relation: string })[];
  otherChildren?: Relative[];
}

/** A person with the people right next to them. Empty facts are left out, and so are hidden ones, by name only. */
export function personView(tree: Tree, ref?: string): PersonView {
  const id = tree.resolve(ref);
  const { id: _, name: _name, otherNames, notes, facts, ...fields } = tree.get(id);
  const told = {
    ...fields,
    ...(otherNames.length > 0 ? { otherNames } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    ...(facts.length > 0 ? { facts } : {}),
  };
  const kin = tree.me !== undefined && tree.me !== id && tree.has(tree.me) ? tree.relationship(id, tree.me) : undefined;
  const otherParents = tree.otherParents(id).map((p) => ({ ...tree.relative(p.id), relation: p.relation }));
  const otherChildren = tree.otherChildren(id).map((c) => tree.relative(c));
  const people = (ids: string[]) => ids.map((x) => tree.relative(x));
  return {
    ...tree.relative(id),
    ...(tree.me === id ? { me: true } : {}),
    ...(kin ? { relationToMe: kin.name ?? kin.path } : {}),
    ...(tree.isShielded(id) ? { hidden: tree.recorded(id) } : told),
    parents: people(tree.parents(id)),
    partners: tree.partners(id).map((p) => ({ ...tree.relative(p), ...coupleFacts(tree, id, p) })),
    children: people(tree.children(id)),
    siblings: people(tree.siblings(id)),
    ...(otherParents.length > 0 ? { otherParents } : {}),
    ...(otherChildren.length > 0 ? { otherChildren } : {}),
  };
}

function coupleFacts(tree: Tree, a: string, b: string): Record<string, string> {
  const words: Record<string, string> = { MARR: 'married', DIV: 'divorced', ENGA: 'engaged' };
  return Object.fromEntries(tree.coupleEvents(a, b).map((e) => [words[e.tag]!, [e.date, e.place].filter(Boolean).join(', ') || 'yes']));
}

export type Direction = 'ancestors' | 'descendants';

/** Draw ancestors or descendants as indented text. Where relatives married each other, somebody comes up twice; what is above them or below them is drawn once. */
export function drawTree(tree: Tree, ref?: string, direction: Direction = 'ancestors', depth = 5): string {
  const root = tree.resolve(ref);
  const lines: string[] = [];
  const describe = (id: string) => {
    const { name, years } = tree.relative(id);
    return `${name}${years ? ` (${years})` : ''} [${id}]`;
  };
  const role = (id: string) => {
    const { sex } = tree.get(id);
    if (direction === 'ancestors') return sex === 'm' ? 'father' : sex === 'f' ? 'mother' : 'parent';
    return sex === 'm' ? 'son' : sex === 'f' ? 'daughter' : 'child';
  };
  const nextOf = (id: string) => (direction === 'ancestors' ? tree.parents(id) : tree.children(id));
  /** On which level somebody was drawn. Only closer to the root is there more to show. */
  const drawn = new Map([[root, 0]]);
  const walk = (id: string, indent: string, level: number, path: string[]) => {
    const next = nextOf(id).filter((x) => !path.includes(x));
    if (next.length > 0 && level === depth) {
      lines.push(`${indent}└─ …`);
      return;
    }
    next.forEach((x, i) => {
      const last = i === next.length - 1;
      const isDrawn = (drawn.get(x) ?? Infinity) <= level + 1 && nextOf(x).length > 0;
      const partners = direction === 'descendants' ? tree.partners(x).map((p) => tree.relative(p).name) : [];
      lines.push(`${indent}${last ? '└─ ' : '├─ '}${role(x)}: ${describe(x)}${partners.length > 0 ? ` + ${partners.join(', ')}` : ''}${isDrawn ? ' (see above)' : ''}`);
      if (isDrawn) return;
      drawn.set(x, level + 1);
      walk(x, indent + (last ? '   ' : '│  '), level + 1, [...path, x]);
    });
  };
  lines.push(describe(root));
  walk(root, '', 0, [root]);
  return lines.join('\n');
}
