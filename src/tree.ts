import { dateFromGedcom, dateToGedcom, normalizeDate, yearRange } from './dates.ts';
import { AmbiguousError, RidniaError } from './errors.ts';
import { describe, otherFacts } from './facts.ts';
import { child, childrenOf, Gedcom, makeNode, pointerOf, pointerTo, type Node } from './gedcom.ts';
import { findLiving } from './living.ts';
import { isNameless, parseTypedName, readName, showName, writeName, type NameParts } from './names.ts';
import { bloodName, kindOf, parseRelation, sexOf, withSex, type Step } from './relations.ts';
import { cite, findSource, listSources, uncite, type SourceInput, type SourceRecord } from './sources.ts';

export type Sex = 'm' | 'f';

export interface Person {
  /** The GEDCOM id without the @ signs, such as "I12". */
  id: string;
  /** Missing for somebody who must have existed but whose name is not known yet. */
  name?: string;
  /** Surname at birth, when the person is known by another one. */
  maiden?: string;
  otherNames: string[];
  sex?: Sex;
  born?: string;
  birthplace?: string;
  died?: string;
  deathplace?: string;
  notes: string[];
  /** Everything else in the record, for reading: occupations, sources, pictures and so on. */
  facts: string[];
}

/** Facts about a person. In an update, an empty string clears the field; a note is always added to the ones there. */
export interface Facts {
  /** Slashes mark the surname, "Ludwig /van Beethoven/"; without them it is the last word. */
  name?: string;
  maiden?: string;
  sex?: Sex | '';
  born?: string;
  birthplace?: string;
  died?: string;
  deathplace?: string;
  note?: string;
  /** Where these facts come from. It is cited for the birth or death given here, or for the person if neither is. */
  source?: SourceInput;
}

/** The facts that a source can be cited for. */
export type Topic = 'birth' | 'death' | 'marriage' | 'person';

/**
 * What to tell about people who may be alive: everything, only their names and relatives, or not even names.
 * It changes what is shown and never what is saved.
 */
export type LivingRule = 'show' | 'names' | 'hide';

export interface AddInput extends Facts {
  name: string;
  /** What the new person is to `of`: "father", "maternal grandfather", "mother.brother.son", or "self" for yourself. */
  relation?: string;
  /** Id or name. Defaults to the person marked as "me". */
  of?: string;
  /** For a new son or daughter: the other parent, if already in the tree. */
  coParent?: string;
  /** Add even though somebody with exactly this name exists. */
  allowSameName?: boolean;
}

export interface Change {
  person: string;
  /** People created on the way without a name, such as an unknown father between you and his father. */
  placeholders: string[];
  /** Assumptions made and gaps noticed. */
  notes: string[];
}

export interface Problem {
  level: 'error' | 'warning';
  /** The same for the same problem, even when the people in it are renamed. */
  key: string;
  message: string;
}

export interface Relative {
  id: string;
  name: string;
  years?: string;
  /** Set when details are left out because the person may be alive. */
  living?: true;
  /** Set when details are left out although the person no longer counts as living: an AI made it so, and the owner has not confirmed it. */
  unconfirmed?: true;
}

/** A place in the tree: the last person who exists, the missing people on the way, and the final link. */
interface Spot {
  anchor: string;
  steps: Step[];
  /** Somebody without a name who already stands in this place. */
  fill?: string;
}

interface Family {
  id: string;
  node: Node;
  /** Husband first, then wife. */
  partners: string[];
  children: string[];
}

interface Index {
  people: Map<string, Node>;
  families: Map<string, Family>;
  /** Families a person is a child in, the family of birth first. */
  childIn: Map<string, { family: string; pedigree?: string }[]>;
  partnerIn: Map<string, string[]>;
  /** People who may be alive; worked out when first asked for. */
  living?: Set<string>;
}

const PERSON_ORDER = ['NAME', 'SEX', 'BIRT', 'DEAT', 'NOTE', 'SOUR', 'FAMC', 'FAMS'];
const FAMILY_ORDER = ['HUSB', 'WIFE', 'MARR', 'CHIL'];
/** What a couple did, recorded in their family. */
const COUPLE = ['MARR', 'DIV', 'ENGA'];
const EVENT_ORDER = ['TYPE', 'DATE', 'PLAC'];
/** Lines of a family that only link people or keep the books. */
const BARE_FAMILY = new Set(['HUSB', 'WIFE', 'CHIL', 'CHAN', 'RIN', 'UID', '_UID', '_UPD', '_RIDNIA_HELD']);
/** Names the person who "me" is. Tags with an underscore are extensions; Family Historian uses this one for the root of a tree. */
const ME = '_ROOT';
/** Marks a person, or a family with its wedding, whose details stay hidden until the owner confirms, see keepHidden. */
const HELD = '_RIDNIA_HELD';
/** More places than this are not listed: nobody wants to choose among them, and each generation doubles their number. */
const MOST_CHOICES = 20;
/** What is told about a source that is cited for nobody else. */
const HIDDEN_SOURCE = '(hidden: cited only for people who may be alive)';

const sameText = (s: string) => s.normalize('NFC').toLowerCase().replaceAll(/['’ʼ`]/g, "'").replaceAll(/[\s/]+/g, ' ').trim();
const hasEvents = (family: Family) => childrenOf(family.node, ...COUPLE).length > 0;
const union = (...lists: string[][]) => [...new Set(lists.flat())];

/** A family tree. The GEDCOM document is the tree; this class only knows how to read and change it. */
export class Tree {
  living: LivingRule = 'show';
  private readonly doc: Gedcom;
  private cache: Index | undefined;

  private constructor(doc: Gedcom) {
    this.doc = doc;
  }

  static empty(): Tree {
    return Tree.parse('');
  }

  static parse(gedcom: string): Tree {
    return new Tree(Gedcom.parse(gedcom));
  }

  toString(): string {
    return this.doc.toString();
  }

  /** Whether another tree holds the same lines. */
  equals(other: Tree): boolean {
    return this.doc.equals(other.doc);
  }

  // ---- reading ----

  get size(): number {
    return this.index.people.size;
  }

  get me(): string | undefined {
    const id = pointerOf(child(this.doc.head, ME));
    return id !== undefined && this.has(id) ? id : undefined;
  }

  ids(): string[] {
    return [...this.index.people.keys()];
  }

  has(id: string): boolean {
    return this.index.people.has(id);
  }

  /** Everything recorded about a person, whatever the rule for the living; use personView for showing. */
  get(id: string): Person {
    const node = this.node(id);
    const person: Person = { id, otherNames: [], notes: this.noteNodes(id).map((n) => this.noteText(n)), facts: otherFacts(this.doc, node, (x) => this.name(x)) };

    const { birth, married, others } = this.names(id);
    const name = this.knownName(id);
    if (name !== undefined) person.name = name;
    const bornAs = birth?.parts.surname;
    if (bornAs && (birth.type === 'maiden' || (married && married.surname !== bornAs))) person.maiden = bornAs;
    person.otherNames = others;

    const sex = this.sex(id);
    if (sex) person.sex = sex;
    const [birt, deat] = [child(node, 'BIRT'), child(node, 'DEAT')];
    const [born, birthplace] = [this.doc.text(child(birt, 'DATE')), this.doc.text(child(birt, 'PLAC'))];
    const [died, deathplace] = [this.doc.text(child(deat, 'DATE')), this.doc.text(child(deat, 'PLAC'))];
    if (born) person.born = dateFromGedcom(born);
    if (birthplace) person.birthplace = birthplace;
    if (deat) person.died = died ? dateFromGedcom(died) : 'unknown';
    if (deathplace) person.deathplace = deathplace;
    return person;
  }

  all(): Person[] {
    return this.ids().map((id) => this.get(id));
  }

  parents(id: string): string[] {
    return (this.birthFamily(id)?.partners ?? []).filter((p) => p !== id);
  }

  children(id: string): string[] {
    return union(...this.familiesOf(id).map((f) => this.birthChildren(f))).filter((c) => c !== id);
  }

  /** People from the same family, and everyone who shares one parent. */
  siblings(id: string): string[] {
    const family = this.birthFamily(id);
    return union(family ? this.birthChildren(family) : [], ...this.parents(id).map((p) => this.children(p))).filter((s) => s !== id);
  }

  partners(id: string): string[] {
    return union(...this.familiesOf(id).map((f) => f.partners)).filter((p) => p !== id);
  }

  /** Adoptive, foster and other parents that the file records next to the birth family. */
  otherParents(id: string): { id: string; relation: string }[] {
    const birth = this.birthFamily(id)?.id;
    return (this.index.childIn.get(id) ?? []).filter((c) => c.family !== birth)
      .flatMap((c) => this.index.families.get(c.family)!.partners.map((p) => ({ id: p, relation: c.pedigree ?? 'other family' })));
  }

  otherChildren(id: string): string[] {
    return union(...this.familiesOf(id).map((f) => f.children)).filter((c) => !this.children(id).includes(c));
  }

  /** Marriage, divorce and the like of a couple, one line for each. */
  coupleEvents(a: string, b: string): { tag: string; date?: string; place?: string }[] {
    return this.familiesOf(a).filter((f) => f.partners.includes(b) && !this.isCoupleShielded(f)).flatMap((f) => childrenOf(f.node, ...COUPLE).map((e) => {
      const [date, place] = [this.doc.text(child(e, 'DATE')), this.doc.text(child(e, 'PLAC'))];
      return { tag: e.tag, ...(date ? { date: dateFromGedcom(date) } : {}), ...(place ? { place } : {}) };
    }));
  }

  name(id: string): string {
    if (this.knownName(id) === undefined) return this.nameless(id);
    return this.isNameHidden(id) ? this.alias(id) : this.knownName(id)!;
  }

  /** Whether a person may be alive. Without a word about a death this is judged by the years of the person and their relatives. */
  isLiving(id: string): boolean {
    this.index.living ??= findLiving(this.ids().map((x) => {
      const node = this.node(x);
      const [birt, deat] = [child(node, 'BIRT'), child(node, 'DEAT')];
      const [birth, death] = [birt, deat].map((e) => yearRange(dateFromGedcom(this.doc.text(child(e, 'DATE')))));
      const weddings = this.familiesOf(x).flatMap((f) => childrenOf(f.node, 'MARR')).map((e) => yearRange(dateFromGedcom(this.doc.text(child(e, 'DATE'))))?.max);
      const sex = this.sex(x);
      return {
        id: x,
        dead: childrenOf(node, 'DEAT', 'BURI', 'CREM', 'PROB').length > 0,
        ...(sex ? { sex } : {}),
        ...(birth ? { birth } : {}),
        ...(death ? { death } : {}),
        married: weddings.filter((y) => y !== undefined && Number.isFinite(y)) as number[],
        parents: this.parents(x),
        children: this.children(x),
        partners: this.partners(x),
      };
    }), new Date().getFullYear());
    return this.index.living.has(id);
  }

  /** Whether the details of a person must not be told. */
  isShielded(id: string): boolean {
    return this.living !== 'show' && (this.isLiving(id) || this.isHeld(id));
  }

  /** What is recorded about a person besides the name, the sex and the relatives: "born", "notes (2)". It does not say what it is. */
  recorded(id: string): string[] {
    const { id: _, name: _name, sex: _sex, otherNames, notes, facts, ...fields } = this.get(id);
    return [...Object.keys(fields), ...Object.entries({ otherNames, notes, facts }).flatMap(([key, list]) => (list.length > 0 ? [`${key} (${list.length})`] : []))];
  }

  /**
   * Call after a change with the tree as it was before. Whoever asks for a change must not learn by it what was hidden, for example by
   * recording a death. So people who were shielded, and about whom there was something to hide, stay so until the owner confirms. The
   * same goes for weddings, which could pass to another couple. Returns what to tell about them.
   */
  keepHidden(before: Tree): string[] {
    const held = before.ids().filter((id) => this.has(id) && !this.isShielded(id) && before.hides(id));
    held.forEach((id) => this.hold(this.node(id)));
    for (const old of before.index.families.values()) {
      const family = this.index.families.get(old.id);
      if (family && hasEvents(old) && before.isCoupleShielded(old) && !this.isCoupleShielded(family)) this.hold(family.node);
    }
    return held.map((id) => `${this.label(id)} does not count as living any more. The change is saved, but what was recorded before stays hidden until the user runs "ridnia confirm ${id}" on the computer with the tree.`);
  }

  /** People who wait for the owner to confirm that they are not alive. */
  unconfirmed(): string[] {
    return this.ids().filter((id) => this.heldNodes(id).length > 0 && !this.isLiving(id));
  }

  /** The owner's word that a person is not alive, after which the details and weddings are told like those of other dead people. */
  confirm(person: string): Change {
    const id = this.resolve(person);
    const held = this.heldNodes(id);
    if (held.length === 0) throw new RidniaError(`${this.label(id)} does not wait for a confirmation.`);
    held.forEach((node) => this.setChild(node, HELD, '', []));
    return { person: id, placeholders: [], notes: [] };
  }

  private isHeld(id: string): boolean {
    return child(this.node(id), HELD) !== undefined;
  }

  private heldNodes(id: string): Node[] {
    return [this.node(id), ...this.familiesOf(id).map((f) => f.node)].filter((node) => child(node, HELD));
  }

  private hold(node: Node): void {
    this.setChild(node, HELD, 'Y', []);
  }

  /** Whether the weddings and the like of a couple must not be told. With one partner missing there is no telling whose they were. */
  private isCoupleShielded(family: Family): boolean {
    return this.living !== 'show' && (family.partners.length < 2 || child(family.node, HELD) !== undefined || family.partners.some((p) => this.isShielded(p)));
  }

  /** Whether something about a person is recorded and not told. */
  private hides(id: string): boolean {
    if (!this.isShielded(id)) return false;
    return this.recorded(id).length > 0 || (this.living === 'hide' && !this.isUnnamed(id)) || this.familiesOf(id).some(hasEvents);
  }

  sources(query = ''): SourceRecord[] {
    const words = sameText(query).split(' ').filter(Boolean);
    const told = this.toldSources();
    return listSources(this.doc).map((s) => (told.has(s.id) ? s : { id: s.id, title: HIDDEN_SOURCE, cited: s.cited })).filter((s: SourceRecord) => {
      const text = sameText([s.id, s.title, s.author, s.archive, s.callNumber].join(' '));
      return words.every((w) => text.includes(w));
    });
  }

  /** Sources cited for somebody who is not shielded, or for what a couple of such people did. A title can tell as much as the fact itself. */
  private toldSources(): Set<string> {
    if (this.living === 'show') return new Set(listSources(this.doc).map((s) => s.id));
    const told = new Set<string>();
    const visit = (node: Node) => {
      const id = node.tag === 'SOUR' ? pointerOf(node) : undefined;
      if (id !== undefined) told.add(id);
      node.children.forEach(visit);
    };
    for (const [id, node] of this.index.people) if (!this.isShielded(id)) node.children.forEach(visit);
    for (const f of this.index.families.values()) if (!this.isCoupleShielded(f)) childrenOf(f.node, ...COUPLE).forEach(visit);
    return told;
  }

  /** A short label that names the person and carries the id. */
  label(id: string): string {
    return `${this.name(id)} [${id}]`;
  }

  relative(id: string): Relative {
    if (this.isShielded(id)) return { id, name: this.name(id), ...(this.isLiving(id) ? { living: true } : { unconfirmed: true }) };
    const { born, died } = this.get(id);
    const years = born || died ? `${born ?? '?'} – ${died ?? ''}`.trim() : undefined;
    return { id, name: this.name(id), ...(years ? { years } : {}) };
  }

  /** Find a person by id, by "me", or by a name or the start of one that fits exactly one person. */
  resolve(ref: string | undefined): string {
    const wanted = (ref ?? 'me').trim();
    const id = wanted.replaceAll('@', '');
    if (this.has(id)) return id;
    if (/^(me|self|я)$/i.test(wanted)) {
      if (this.me !== undefined) return this.me;
      throw new RidniaError(
        this.size === 0
          ? 'The tree is empty. Add the user first, with relation "self".'
          : 'The file does not say who "me" is. Find the user in the tree, ask if unsure, and mark that person as me.',
      );
    }
    const key = sameText(wanted);
    const people = this.all().map((p) => ({ id: p.id, names: this.searchable(p) }));
    let found = people.filter((p) => p.names.includes(key));
    if (found.length === 0) {
      found = people.filter((p) => {
        const parts = p.names.join(' ').split(' ');
        const isHidden = this.isNameHidden(p.id);
        return key.split(' ').every((word) => parts.some((part) => (isHidden ? part === word : part.startsWith(word))));
      });
    }
    if (found.length === 1) return found[0]!.id;
    if (found.length === 0) throw new RidniaError(`Nobody in the tree matches "${wanted}".`);
    const list = found.slice(0, 10).map((p) => this.labelWithBirth(p.id)).join('; ');
    throw new RidniaError(`"${wanted}" fits ${found.length} people; use an id: ${list}${found.length > 10 ? '; …' : ''}.`);
  }

  /** Everyone whose names, id, dates, places, notes or other facts contain every word of the query. */
  find(query = ''): Person[] {
    const words = sameText(query).split(' ').filter(Boolean);
    return this.all().filter((p) => {
      // Finding a living person by a hidden date would tell the date, and by a part of a hidden name, letter by letter, the name.
      if (this.isShielded(p.id)) {
        const shown = sameText([p.id, ...this.searchable(p)].join(' '));
        return words.every((w) => (this.isNameHidden(p.id) ? shown.split(' ').includes(w) : shown.includes(w)));
      }
      const text = sameText([p.id, p.name, p.maiden, p.born, p.birthplace, p.died, p.deathplace, ...p.otherNames, ...p.notes, ...p.facts].join(' '));
      return words.every((w) => text.includes(w));
    });
  }

  /** What `person` is to `of`, with the path between them. */
  relationship(person: string, of: string): { name?: string; path: string; via: Relative[] } | undefined {
    const kin = this.kinship(this.resolve(person), this.resolve(of));
    return kin && { ...kin, via: kin.via.map((id) => this.relative(id)) };
  }

  private kinship(to: string, from: string): { name?: string; path: string; via: string[] } | undefined {
    const step = (kind: Step, id: string) => withSex(kind, this.sex(id));

    // A birth family counts as an ancestor too: brothers are brothers even when no parent is recorded.
    const climb = (start: string) => {
      const paths = new Map([[start, [start]]]);
      for (const [id, path] of paths) {
        if (!this.has(id)) continue;
        for (const up of [...this.parents(id), `family ${this.birthFamily(id)?.id ?? `of ${id}`}`]) if (!paths.has(up)) paths.set(up, [...path, up]);
      }
      return paths;
    };
    const [ups, downs] = [climb(from), climb(to)];
    const length = (id: string) => ups.get(id)!.length + downs.get(id)!.length;
    const common = [...ups.keys()].filter((id) => downs.has(id)).sort((a, b) => length(a) - length(b))[0];
    if (common !== undefined) {
      const up = ups.get(common)!;
      const down = downs.get(common)!.toReversed();
      // Up to a shared parent and down again is a brother or sister, which is how people say it.
      const over = up.length > 1 && down.length > 1;
      const climbed = over ? up.slice(0, -1) : up;
      const [turn, ...descended] = down.slice(1);
      const path = [
        ...climbed.slice(1).map((id) => step('parent', id)),
        ...(turn === undefined ? [] : [step(over ? 'sibling' : 'child', turn)]),
        ...descended.map((id) => step('child', id)),
      ];
      return {
        name: bloodName(up.length - 1, down.length - 1, this.sex(to)),
        path: path.join('.') || 'self',
        via: [...climbed, ...down.slice(1)],
      };
    }

    // No shared ancestor: look for the shortest way through marriages.
    const seen = new Map<string, { steps: Step[]; ids: string[] }>([[from, { steps: [], ids: [from] }]]);
    for (const [id, { steps, ids }] of seen) {
      if (id === to) {
        return { ...(steps.length === 1 ? { name: steps[0]! } : {}), path: steps.join('.'), via: ids };
      }
      const next: [Step, string[]][] = [['partner', this.partners(id)], ['parent', this.parents(id)], ['sibling', this.siblings(id)], ['child', this.children(id)]];
      for (const [kind, people] of next) {
        for (const p of people) if (!seen.has(p)) seen.set(p, { steps: [...steps, step(kind, p)], ids: [...ids, p] });
      }
    }
    return undefined;
  }

  /** Broken links are errors; dates that cannot all be true are warnings. */
  check(): Problem[] {
    const problems: Problem[] = [];
    const error = (key: string, message: string) => problems.push({ level: 'error', key, message });
    const warn = (key: string, message: string) => problems.push({ level: 'warning', key, message });
    const { people, families } = this.index;

    for (const record of this.doc.records) {
      for (const link of childrenOf(record, 'HUSB', 'WIFE', 'CHIL', 'FAMC', 'FAMS', ME)) {
        const id = pointerOf(link);
        const isFamily = link.tag === 'FAMC' || link.tag === 'FAMS';
        if (id !== undefined && !(isFamily ? families : people).has(id)) {
          error(`link ${record.xref} ${link.tag} ${id}`, `${record.xref ?? 'The header'} points to ${isFamily ? 'family' : 'person'} "${id}", which is not in the file.`);
        }
      }
    }
    for (const f of families.values()) if (f.partners.length > 2) warn(`partners ${f.id}`, `Family ${f.id} has more than two partners: ${f.partners.map((p) => this.label(p)).join(', ')}.`);

    const facts = new Map(this.all().map((p) => [p.id, { ...p, birth: yearRange(p.born), death: yearRange(p.died) }]));
    for (const p of facts.values()) {
      const who = this.label(p.id);
      const quoted = (date: string) => (this.isShielded(p.id) ? '' : ` "${date}"`);
      if (this.isOwnAncestor(p.id)) error(`ancestor ${p.id}`, `${who} is their own ancestor.`);
      if (p.born !== undefined && !p.birth) warn(`birth year ${p.id}`, `${who}: no year in the birth date${quoted(p.born)}.`);
      if (p.died !== undefined && p.died !== 'unknown' && !p.death) warn(`death year ${p.id}`, `${who}: no year in the death date${quoted(p.died)}.`);
      // A few guesses and the warnings about them would give a hidden year away.
      if (this.isShielded(p.id)) continue;
      if (p.birth && p.death && p.death.max < p.birth.min) warn(`died before ${p.id}`, `${who} died before being born.`);
      if (p.birth && p.death && p.death.min - p.birth.max > 115) warn(`age ${p.id}`, `${who} would have lived more than 115 years.`);
      if (!p.birth) continue;
      for (const id of this.parents(p.id)) {
        if (this.isShielded(id)) continue;
        const parent = facts.get(id)!;
        if (parent.birth && p.birth.max - parent.birth.min < 12) warn(`young ${id} ${p.id}`, `${this.label(id)} would be younger than 12 when ${who} was born.`);
        else if (parent.birth && p.birth.min - parent.birth.max > (parent.sex === 'f' ? 60 : 90)) warn(`old ${id} ${p.id}`, `${this.label(id)} looks too old to be a parent of ${who}.`);
        if (parent.death && p.birth.min - parent.death.max > (parent.sex === 'f' ? 0 : 1)) warn(`posthumous ${id} ${p.id}`, `${who} was born after ${this.label(id)} died.`);
      }
    }
    return problems;
  }

  // ---- changing ----

  add(input: AddInput): Change {
    const facts = this.cleanFacts(input);
    if (!facts.name) throw new RidniaError('A new person needs a name.');
    const relation = input.relation?.trim();
    const self = relation !== undefined && /^(self|me|я)$/i.test(relation);
    if (self && this.me !== undefined) throw new RidniaError(`"me" is already ${this.label(this.me)}.`);
    const of = relation && !self ? this.resolve(input.of) : undefined; // Say who is missing before anything else.
    if (!relation && input.of) throw new RidniaError('Say what the new person is to `of`: pass a relation.');

    const wanted = [facts.name, ...(facts.maiden ? [showName({ ...parseTypedName(facts.name), surname: facts.maiden })] : [])].map(sameText);
    const same = this.all().filter((p) => this.searchable(p).some((n) => wanted.includes(n)));
    if (same.length > 0 && !input.allowSameName) {
      const who = same.map((p) => this.labelWithBirth(p.id)).join('; ');
      throw new RidniaError(
        `Somebody with this name is already in the tree: ${who}. If it is the same person, update or link them. ` +
          'If it is a namesake, add again and allow the same name.',
      );
    }

    if (of === undefined || !relation) {
      const id = this.create(facts);
      if (self) this.setMe(id);
      const change: Change = { person: id, placeholders: [], notes: self ? [] : [`${this.label(id)} is not linked to anyone yet.`] };
      this.citeFacts(id, facts, change);
      return change;
    }

    const spot = this.chooseSpot(of, relation, facts.sex || undefined);
    const last = spot.steps.at(-1)!;
    const sex = this.agreeSex(facts.name, facts.sex || undefined, sexOf(last));
    const change: Change = { person: '', placeholders: [], notes: [] };

    if (spot.fill !== undefined) {
      change.person = spot.fill;
      change.notes.push(`Named a person who was in the tree as ${this.nameless(spot.fill)}.`);
      const agreed = this.agreeSex(facts.name, sex, this.sex(spot.fill));
      this.write(spot.fill, { ...facts, ...(agreed ? { sex: agreed } : {}) });
      if (input.coParent) this.addCoParent(last, change.person, input.coParent, change);
    } else {
      const anchor = this.createPath(spot, change);
      change.person = this.create({ ...facts, ...(sex ? { sex } : {}) });
      this.attach(last, anchor, change.person, change, input.coParent);
    }
    this.citeFacts(change.person, facts, change);
    this.noteGaps(change);
    return change;
  }

  /** Put somebody who is already in the tree into a place in it. */
  link(input: { person: string; relation: string; of?: string; coParent?: string }): Change {
    const id = this.resolve(input.person);
    const of = this.resolve(input.of);
    if (id === of) throw new RidniaError('A person cannot be linked to themselves.');
    const spot = this.chooseSpot(of, input.relation, this.sex(id), id);
    const last = spot.steps.at(-1)!;
    const sex = this.agreeSex(this.label(id), this.sex(id), sexOf(last));
    const change: Change = { person: id, placeholders: [], notes: [] };

    if (spot.fill !== undefined) {
      change.notes.push(`Took the place of ${this.nameless(spot.fill)}.`);
      if (sex) this.write(id, { sex });
      this.takePlace(spot.fill, id);
      if (input.coParent) this.addCoParent(last, id, input.coParent, change);
    } else {
      const anchor = this.createPath(spot, change);
      if (sex) this.write(id, { sex });
      this.attach(last, anchor, id, change, input.coParent);
    }
    this.noteGaps(change);
    return change;
  }

  /** Remove the direct parent, child or partner link between two people. Returns what was recorded about a couple and went with it. */
  unlink(a: string, b: string): string[] {
    const [x, y] = [this.resolve(a), this.resolve(b)];
    let found = false;
    for (const [kid, parent] of [[x, y], [y, x]] as const) {
      for (const f of this.familiesOf(parent).filter((f) => f.children.includes(kid))) {
        const others = f.partners.filter((p) => p !== parent);
        if (this.birthFamily(kid)?.id === f.id && others.length > 0) this.addChild(this.createFamily(others), kid);
        else this.removeChild(f.id, kid);
        this.pruneFamily(f.id);
        found = true;
      }
    }
    if (found) return [];
    const couples = this.familiesOf(x).filter((f) => f.partners.includes(y));
    if (couples.length === 0) {
      throw new RidniaError(`${this.label(x)} and ${this.label(y)} have no direct link. Siblings are linked through their family.`);
    }
    const kids = union(...couples.map((f) => f.children));
    if (kids.length > 0) {
      throw new RidniaError(`${this.label(x)} and ${this.label(y)} are the parents of ${kids.map((k) => this.label(k)).join(', ')}. Unlink the child from the wrong parent instead.`);
    }
    const isPrivate = couples.some((f) => this.isCoupleShielded(f));
    const tell = (c: Node) => {
      const text = describe(this.doc, c, (id) => this.name(id));
      return isPrivate ? text.slice(0, text.indexOf(':')) : text;
    };
    const lost = couples.flatMap((f) => f.node.children.filter((c) => !BARE_FAMILY.has(c.tag)).map(tell));
    couples.forEach((f) => this.removeRecord(f.id));
    return lost;
  }

  update(person: string, facts: Facts & { me?: boolean; editNote?: { number: number; text: string } }): Change {
    const id = this.resolve(person);
    const clean = this.cleanFacts(facts);
    if (clean.name === '') throw new RidniaError('A name cannot be cleared; remove the person instead.');
    const change: Change = { person: id, placeholders: [], notes: [] };
    for (const [topic, tag, date, place] of [['birth', 'BIRT', clean.born, clean.birthplace], ['death', 'DEAT', clean.died, clean.deathplace]] as const) {
      const event = child(this.node(id), tag);
      const isOther = (date && dateFromGedcom(this.doc.text(child(event, 'DATE'))) !== date) || (place && this.doc.text(child(event, 'PLAC')) !== place);
      // Silence would say that a guess about a hidden date is right.
      const isChanged = this.isShielded(id) ? date || place : isOther;
      if (isChanged && childrenOf(event, 'SOUR').length > 0) {
        change.notes.push(`The ${topic} already had a source, cited for what was recorded before. Check that it supports the change, or remove it.`);
      }
    }
    this.write(id, clean);
    this.citeFacts(id, clean, change);
    if (facts.editNote) this.editNote(id, facts.editNote.number, facts.editNote.text);
    if (facts.me) this.setMe(id);
    return change;
  }

  /** Say where something already recorded comes from. For a marriage, `partner` tells which one. */
  addSource(person: string, about: Topic, source: SourceInput, partner?: string): Change {
    const id = this.resolve(person);
    const change: Change = { person: id, placeholders: [], notes: [] };
    this.citeFor(about, this.factNode(id, about, partner), source, change);
    this.stamp(this.node(id));
    return change;
  }

  /** Take a source away from a fact. The source stays in the file for other facts. */
  removeSource(person: string, about: Topic, source: string, partner?: string): Change {
    const id = this.resolve(person);
    const found = findSource(this.doc, { title: source });
    if (found === undefined) throw new RidniaError(`There is no source "${source}" in the file.`);
    if (!uncite(this.doc, this.factNode(id, about, partner), found)) throw new RidniaError(`Source ${found} is not cited for the ${about} of ${this.label(id)}.`);
    this.stamp(this.node(id));
    return { person: id, placeholders: [], notes: [] };
  }

  /** Remove a person and every link to them. Returns the people who lost a link. */
  remove(person: string): { removed: string; unlinked: string[] } {
    const id = this.resolve(person);
    const removed = this.label(id);
    const unlinked = union(this.parents(id), this.partners(id), this.children(id));
    const families = union(this.familiesOf(id).map((f) => f.id), (this.index.childIn.get(id) ?? []).map((c) => c.family));
    this.removeRecord(id);
    families.forEach((f) => this.pruneFamily(f));
    return { removed, unlinked };
  }

  // ---- finding the place for a relation ----

  private chooseSpot(of: string, relation: string, sex: Sex | undefined, linking?: string): Spot {
    const steps = parseRelation(relation);
    steps[steps.length - 1] = withSex(steps.at(-1)!, sex);
    const taken: string[] = [];
    const spots: Spot[] = [];
    for (const spot of this.spots(of, steps, { taken, linking, seen: new Set() })) {
      if (linking !== undefined && spot.fill === linking) continue;
      spots.push(spot);
      if (spots.length > MOST_CHOICES) {
        throw new RidniaError(`"${relation}" of ${this.label(of)} can mean more than ${MOST_CHOICES} different places. Ask through whom they are related, and spell it out as a path such as father.mother.father.`);
      }
    }
    if (linking !== undefined && taken.includes(linking)) throw new RidniaError(`${this.label(linking)} is already ${relation} of ${this.label(of)}.`);
    if (spots.length === 1) return spots[0]!;
    if (spots.length === 0) {
      throw new RidniaError(
        `${this.label(of)} already has everyone that "${relation}" can mean: ${union(taken).map((t) => this.label(t)).join(', ')}. ` +
          'Update that person, or unlink them first if they are wrong.',
      );
    }
    throw new AmbiguousError(
      `"${relation}" of ${this.label(of)} can mean ${spots.length} different places. Ask which one, then repeat with:`,
      spots.map((s) => ({
        of: s.anchor,
        relation: s.steps.join('.'),
        meaning: `${s.steps.toReversed().join(' of the ')} of ${this.label(s.anchor)}`,
      })),
    );
  }

  /** Every place the steps can lead to, found one by one so that the caller can stop. */
  private *spots(from: string, steps: Step[], search: { taken: string[]; linking: string | undefined; seen: Set<string> }): Generator<Spot> {
    const { taken, linking, seen } = search;
    // Relatives who married each other, or a path that goes back and forth, lead to the same person again and again.
    const here = `${from} ${steps.length}`;
    if (seen.has(here)) return;
    seen.add(here);

    const tree = this;
    const [step, ...rest] = steps as [Step, ...Step[]];
    const isLast = rest.length === 0;
    function* missing(first: Step): Generator<Spot> {
      // Nobody becomes a relative of themselves.
      if (from !== linking) for (const path of tree.missingPaths([first, ...rest])) yield { anchor: from, steps: path };
    }
    const go = (id: string) => this.spots(id, rest, search);
    const wanted = sexOf(step);

    if (kindOf(step) === 'parent') {
      const parents = this.parents(from);
      const unclear = parents.find((p) => this.sex(p) === undefined);
      if (wanted && unclear && !parents.some((p) => this.sex(p) === wanted)) {
        throw new RidniaError(`${this.label(from)} has a parent of unknown sex, ${this.label(unclear)}. Set their sex first.`);
      }
      const matching = parents.filter((p) => !wanted || this.sex(p) === wanted);
      for (const p of matching) {
        if (!isLast) yield* go(p);
        else if (!this.isUnnamed(p)) taken.push(p);
        else if (from !== linking) yield { anchor: from, steps: [step], fill: p };
      }
      if (parents.length >= 2) {
        if (matching.length === 0) taken.push(...parents);
      } else if (wanted) {
        if (matching.length === 0) yield* missing(step);
      } else if (isLast || unclear) yield* missing('parent');
      else for (const slot of ['father', 'mother'] as const) if (!parents.some((p) => this.sex(p) === sexOf(slot))) yield* missing(slot);
      return;
    }

    const kind = kindOf(step);
    const relatives = kind === 'child' ? this.children(from) : kind === 'sibling' ? this.siblings(from) : this.partners(from);
    const matching = relatives.filter((id) => !wanted || this.sex(id) === wanted);
    if (!isLast) {
      if (matching.length === 0) yield* missing(step);
      for (const id of matching) yield* go(id);
      return;
    }
    taken.push(...matching);
    const unnamed = matching.find((id) => this.isUnnamed(id));
    if (from !== linking) yield { anchor: from, steps: [step], ...(unnamed === undefined ? {} : { fill: unnamed }) };
  }

  /** Paths through people nobody recorded. An intermediate "parent" there is either the father or the mother. */
  private *missingPaths(steps: Step[]): Generator<Step[]> {
    const [step, ...rest] = steps as [Step, ...Step[]];
    if (rest.length === 0) return yield [step];
    for (const head of step === 'parent' ? (['father', 'mother'] as const) : [step]) for (const tail of this.missingPaths(rest)) yield [head, ...tail];
  }

  // ---- building ----

  private createPath(spot: Spot, change: Change): string {
    let at = spot.anchor;
    for (const step of spot.steps.slice(0, -1)) {
      const sex = sexOf(step);
      const id = this.create(sex ? { sex } : {});
      change.placeholders.push(id);
      this.attach(step, at, id, change);
      at = id;
    }
    return at;
  }

  /** Make `id` the `step` of `anchor`. */
  private attach(step: Step, anchor: string, id: string, change: Change, coParent?: string): void {
    const kind = kindOf(step);
    if (kind === 'parent') this.addParent(anchor, id, change);
    else if (kind === 'child') this.addToParent(anchor, id, change, coParent === undefined ? undefined : this.resolve(coParent));
    else if (kind === 'partner') this.createFamily([anchor, id]);
    else this.addSibling(anchor, id, change);
    if (kind !== 'child' && coParent) this.addCoParent(step, id, coParent, change);
  }

  private addCoParent(step: Step, kid: string, coParent: string, change: Change): void {
    if (kindOf(step) !== 'child') throw new RidniaError('A co-parent only makes sense for a son, daughter or child.');
    this.addParent(kid, this.resolve(coParent), change);
  }

  private addSibling(anchor: string, id: string, change: Change): void {
    const [mine, theirs] = [this.birthFamily(anchor), this.birthFamily(id)];
    if (mine && theirs) {
      throw new RidniaError(`${this.label(anchor)} and ${this.label(id)} both have a family of birth already. Link the parents they share instead.`);
    }
    const family = mine?.id ?? theirs?.id ?? this.createFamily([]);
    if (!mine) this.addChild(family, anchor);
    if (!theirs) this.addChild(family, id);
    if (this.parents(id).length > 0) {
      change.notes.push(
        `${this.label(id)} now has the same parents as ${this.label(anchor)}: ${this.parents(id).map((p) => this.label(p)).join(' and ')}. For a half-sibling, unlink the parent they do not share.`,
      );
    }
  }

  private addToParent(parent: string, kid: string, change: Change, coParent?: string): void {
    if (this.birthFamily(kid)) {
      this.addParent(kid, parent, change);
      if (coParent) this.addParent(kid, coParent, change);
      return;
    }
    const partners = coParent === undefined ? [parent] : [parent, coParent];
    this.addChild(this.familyOf(partners)?.id ?? this.createFamily(partners), kid);
  }

  private addParent(kid: string, parent: string, change: Change): void {
    const family = this.birthFamily(kid);
    if (!family) return this.addToParent(parent, kid, change);
    if (family.partners.includes(parent)) return;
    if (family.partners.length >= 2) {
      throw new RidniaError(`${this.label(kid)} already has two parents: ${family.partners.map((p) => this.label(p)).join(' and ')}.`);
    }
    // If the two parents already are a couple, the child moves to them. Otherwise the parent joins the child's family.
    const couple = this.familyOf([...family.partners, parent]);
    if (couple) {
      this.addChild(couple.id, kid);
      this.pruneFamily(family.id);
      return;
    }
    this.addPartner(family.id, parent);
    const others = this.birthChildren(family).filter((c) => c !== kid);
    if (others.length > 0) {
      change.notes.push(`${this.label(parent)} is now also a parent of ${others.map((c) => this.label(c)).join(', ')}, who ${others.length > 1 ? 'are' : 'is'} in the same family. Unlink where that is wrong.`);
    }
  }

  /** Move everything recorded about an unnamed person to `id`, and remove the unnamed one. */
  private takePlace(unnamed: string, id: string): void {
    if (this.birthFamily(unnamed) && this.birthFamily(id)) {
      throw new RidniaError(`${this.label(id)} and ${this.nameless(unnamed)} both have a family of birth. Unlink one of them from it first.`);
    }
    const isSecret = this.hides(unnamed);
    const before = this.familiesOf(id).filter((f) => f.partners.length === 2);
    const theirs = this.familiesOf(unnamed).map((f) => f.id);
    const [from, to] = [this.node(unnamed), this.node(id)];
    for (const node of [...from.children]) {
      if (node.tag === 'NAME' || node.tag === 'SEX') continue;
      this.doc.remove(from, node);
      this.insertOrdered(to, node, PERSON_ORDER);
    }
    this.doc.repoint(unnamed, id);
    this.removeRecord(unnamed);
    // Both may have been in a family with the same partner; that is now one family twice.
    for (const old of before) {
      const twin = theirs.map((f) => this.index.families.get(f)!).find((f) => f.id !== old.id && old.partners.every((p) => f.partners.includes(p)));
      if (twin) this.mergeFamily(twin.id, old.id);
    }
    if (isSecret && !this.isHeld(id)) this.hold(this.node(id));
  }

  private mergeFamily(from: string, into: string): void {
    const [a, b] = [this.index.families.get(from)!, this.index.families.get(into)!];
    for (const p of a.partners) for (const link of childrenOf(this.node(p), 'FAMS')) if (pointerOf(link) === from) this.doc.remove(this.node(p), link);
    for (const node of [...a.node.children]) {
      if (node.tag === 'HUSB' || node.tag === 'WIFE') continue;
      this.doc.remove(a.node, node);
      this.insertOrdered(b.node, node, FAMILY_ORDER);
    }
    this.doc.repoint(from, into);
    this.removeRecord(from);
  }

  /** Point out likely omissions near the change instead of guessing. */
  private noteGaps(change: Change): void {
    const id = change.person;
    const lonely = (p: string) => this.parents(p).length === 1;
    const note = (text: string) => {
      if (!change.notes.includes(text)) change.notes.push(text);
    };
    if (lonely(id)) {
      const others = this.partners(this.parents(id)[0]!);
      if (others.length > 0) note(`Only one parent of ${this.label(id)} is recorded. The other may be ${others.map((o) => this.label(o)).join(' or ')}.`);
    }
    for (const kid of this.children(id)) {
      for (const s of this.siblings(kid)) {
        if (lonely(s) && !this.parents(s).includes(id)) {
          note(`${this.label(s)} is a sibling of ${this.label(kid)} but is not linked to ${this.label(id)}. Link them if it is the same parent.`);
        }
      }
    }
    for (const partner of this.partners(id)) {
      for (const kid of this.children(partner)) {
        if (lonely(kid) && kid !== id) note(`${this.label(kid)} has only one recorded parent, ${this.label(partner)}. Link ${this.label(id)} too if they are the other parent.`);
      }
    }
  }

  private citeFacts(id: string, facts: Facts, change: Change): void {
    if (!facts.source) return;
    const topics: Topic[] = [];
    if (facts.born || facts.birthplace) topics.push('birth');
    if (facts.died || facts.deathplace) topics.push('death');
    for (const topic of topics.length > 0 ? topics : (['person'] as const)) this.citeFor(topic, this.factNode(id, topic), facts.source, change);
  }

  private citeFor(topic: Topic, fact: Node, source: SourceInput, change: Change): void {
    const title = source.title.trim();
    if (!title) throw new RidniaError('A source needs a title.');
    if (/^@?S\d+@?$/.test(title) && findSource(this.doc, { title }) === undefined) throw new RidniaError(`There is no source ${title} in the file. Give its title to add it.`);
    const known = findSource(this.doc, source);
    const hidden = known === undefined || this.toldSources().has(known) ? undefined : listSources(this.doc).find((s) => s.id === known)!;
    const id = cite(this.doc, fact, { ...source, title });
    const isTold = this.toldSources().has(id);
    // Citing a hidden source for somebody who is not shielded makes it visible, so only what the caller knows already may be in it.
    if (hidden && isTold && (['title', 'author', 'archive', 'callNumber'] as const).some((k) => hidden[k] && sameText(hidden[k]) !== sameText(source[k] ?? ''))) {
      throw new RidniaError(
        `Source "${title}" is cited only for people who may be alive, and there is more in it than you were told. ` +
          'If it is the same source, give its title, author, archive and reference as the user knows them. Otherwise use another title.',
      );
    }
    const name = isTold ? this.sources().find((s) => s.id === id)!.title : title;
    change.notes.push(`Cited ${known === undefined ? 'a new source' : 'a source already in the file'} for the ${topic}: ${name} [${id}].`);
  }

  /** The line that a source for this topic belongs under. */
  private factNode(id: string, about: Topic, partner?: string): Node {
    const person = this.node(id);
    if (about === 'person') return person;
    if (about !== 'marriage') {
      const event = child(person, about === 'birth' ? 'BIRT' : 'DEAT');
      if (!event) throw new RidniaError(`Nothing is recorded about the ${about} of ${this.label(id)} yet. Record it and give the source with it.`);
      return event;
    }
    const other = partner === undefined ? undefined : this.resolve(partner);
    const weddings = this.familiesOf(id).filter((f) => other === undefined || f.partners.includes(other)).flatMap((f) => childrenOf(f.node, 'MARR'));
    if (weddings.length === 0) throw new RidniaError(`No marriage of ${this.label(id)}${other ? ` and ${this.label(other)}` : ''} is recorded in the file.`);
    if (weddings.length > 1) throw new RidniaError(`${this.label(id)} has several marriages. Name the partner.`);
    return weddings[0]!;
  }

  private agreeSex(who: string, a: Sex | undefined, b: Sex | undefined): Sex | undefined {
    if (a && b && a !== b) throw new RidniaError(`${who} is recorded as ${a === 'm' ? 'male' : 'female'}, which does not fit this place in the tree.`);
    return a ?? b;
  }

  private cleanFacts(input: Facts): Facts {
    const facts: Facts = {};
    for (const field of ['name', 'maiden', 'born', 'birthplace', 'died', 'deathplace', 'note'] as const) {
      const value = input[field]?.trim();
      if (value === undefined) continue;
      facts[field] = value && (field === 'born' || field === 'died') ? normalizeDate(value, field) : value;
    }
    if (facts.name) parseTypedName(facts.name);
    if (input.sex !== undefined) {
      if (input.sex !== 'm' && input.sex !== 'f' && input.sex !== '') throw new RidniaError('Sex must be m or f.');
      facts.sex = input.sex;
    }
    if (input.source) facts.source = input.source;
    return facts;
  }

  // ---- person records ----

  private node(id: string): Node {
    const node = this.index.people.get(id);
    if (!node) throw new RidniaError(`There is no person with id "${id}".`);
    return node;
  }

  private sex(id: string): Sex | undefined {
    const written = child(this.node(id), 'SEX')?.value.trim().toLowerCase();
    if (written === 'm' || written === 'f') return written;
    if (written !== undefined) return undefined;
    // Without a SEX line, the role in a family tells.
    for (const f of this.familiesOf(id)) for (const link of childrenOf(f.node, 'HUSB', 'WIFE')) if (pointerOf(link) === id) return link.tag === 'HUSB' ? 'm' : 'f';
    return undefined;
  }

  private knownName(id: string): string | undefined {
    const { birth, married } = this.names(id);
    if (!birth || isNameless(birth.parts)) return undefined;
    return showName({ ...birth.parts, surname: married?.surname ?? birth.parts.surname });
  }

  private isUnnamed(id: string): boolean {
    return this.knownName(id) === undefined;
  }

  private isNameHidden(id: string): boolean {
    return this.living === 'hide' && this.isShielded(id);
  }

  /** Who a person is without telling the name: "(living aunt of the user)". */
  private alias(id: string): string {
    const me = this.me;
    if (id === me) return '(the user)';
    const kin = me === undefined ? undefined : this.kinship(id, me);
    const word = this.isLiving(id) ? 'living' : 'unconfirmed';
    if (!kin) return `(${word} person)`;
    return `(${word} ${kin.name ?? kin.path.split('.').toReversed().join(' of the ')} of the user)`;
  }

  private labelWithBirth(id: string): string {
    const born = this.isShielded(id) ? undefined : this.get(id).born;
    return `${this.label(id)}${born ? `, born ${born}` : ''}`;
  }

  /** Who an unnamed person is, in words: "(unnamed father of Taras Koval)". */
  private nameless(id: string, depth = 0): string {
    const role = (m: string, f: string, x: string) => (this.sex(id) === 'm' ? m : this.sex(id) === 'f' ? f : x);
    const near: [string, string | undefined][] = [
      [role('father', 'mother', 'parent'), this.children(id)[0]],
      [role('son', 'daughter', 'child'), this.parents(id)[0]],
      [role('husband', 'wife', 'partner'), this.partners(id)[0]],
      [role('brother', 'sister', 'sibling'), this.siblings(id)[0]],
    ];
    const known = near.find(([, other]) => other !== undefined && !this.isUnnamed(other)) ?? near.find(([, other]) => other !== undefined);
    if (!known || depth > 3) return '(name unknown)';
    const next = known[1]!;
    const other = (this.isUnnamed(next) ? this.nameless(next, depth + 1) : this.name(next)).replace(/^\((?:unnamed |living |unconfirmed |the )(.*)\)$/, 'the $1');
    return `(unnamed ${known[0]} of ${other})`;
  }

  /** The name at birth, the surname in marriage in either of the two ways programs write it, and any other names. */
  private names(id: string) {
    const nodes = childrenOf(this.node(id), 'NAME');
    const type = (n: Node) => this.doc.text(child(n, 'TYPE')).toLowerCase();
    const main = nodes.find((n) => !['married', 'aka'].includes(type(n))) ?? nodes[0];
    const marriedNode = nodes.find((n) => n !== main && type(n) === 'married');
    const inline = child(main, '_MARNM');
    const inlineText = this.doc.text(inline);
    const surname = marriedNode ? readName(this.doc.text(marriedNode)).surname : inlineText.includes('/') ? readName(inlineText).surname : inlineText;
    return {
      main,
      marriedNode,
      inline,
      ...(main ? { birth: { parts: readName(this.doc.text(main)), type: type(main) } } : {}),
      ...(surname ? { married: { surname } } : {}),
      others: [
        ...nodes.filter((n) => n !== main && n !== marriedNode).map((n) => showName(readName(this.doc.text(n)))),
        ...nodes.flatMap((n) => childrenOf(n, 'NICK', '_AKA')).map((n) => this.doc.text(n)),
      ].filter(Boolean),
    };
  }

  /** Every way to write the full name of a person, for comparing. */
  private spellings(p: Person): string[] {
    const { birth } = this.names(p.id);
    return union([p.name ?? '', birth ? showName(birth.parts) : '', ...p.otherNames].map(sameText).filter(Boolean));
  }

  /** The names a person is found by. For shielded people a maiden name or a nickname is hidden, and finding them by it would tell it. */
  private searchable(p: Person): string[] {
    return this.isShielded(p.id) ? [sameText(p.name ?? '')].filter(Boolean) : this.spellings(p);
  }

  private writeName(id: string, name: string | undefined, maiden: string | undefined): void {
    const person = this.node(id);
    const { main, marriedNode, inline, birth, married } = this.names(id);
    const old: NameParts = birth?.parts ?? { before: '', surname: '', after: '' };
    const known = name === undefined ? { ...old, surname: married?.surname ?? old.surname } : parseTypedName(name);
    const wasBorn = married || birth?.type === 'maiden' ? old.surname : '';
    const bornAs = maiden ?? wasBorn;
    const marriedName = bornAs && known.surname && bornAs !== known.surname ? known.surname : undefined;

    const parts = { ...known, surname: bornAs || known.surname };
    const node = main ?? this.insertOrdered(person, makeNode('NAME'), PERSON_ORDER);
    this.doc.setText(node, writeName(parts));
    for (const [tag, value] of [['GIVN', parts.before], ['SURN', parts.surname]] as const) {
      const piece = child(node, tag);
      if (piece && value) this.doc.setText(piece, value);
      else if (piece) this.doc.remove(node, piece);
    }
    // "Paraska, née Lys" with no other surname: say that this is the maiden name.
    if (maiden && !marriedName) this.setChild(node, 'TYPE', this.doc.v7 ? 'MAIDEN' : 'maiden', EVENT_ORDER);
    else if (birth?.type === 'maiden' && (marriedName || maiden === '')) this.setChild(node, 'TYPE', '', EVENT_ORDER);

    if (marriedNode) {
      if (!marriedName) this.doc.remove(person, marriedNode);
      else {
        this.doc.setText(marriedNode, writeName(known));
        for (const [tag, value] of [['GIVN', known.before], ['SURN', known.surname]] as const) if (child(marriedNode, tag)) this.setChild(marriedNode, tag, value, []);
      }
    } else if (inline || (marriedName && this.writesInlineMarriedNames())) {
      this.setChild(node, '_MARNM', marriedName ?? '', []);
    } else if (marriedName) {
      const extra = makeNode('NAME', '', [makeNode('TYPE', this.doc.v7 ? 'MARRIED' : 'married')]);
      this.doc.insert(person, extra, person.children.indexOf(node) + 1);
      this.doc.setText(extra, writeName(known));
    }
  }

  /** MyHeritage and some others keep the married surname in a _MARNM line under the name; follow the file. */
  private writesInlineMarriedNames(): boolean {
    return /^MYHERITAGE/i.test(child(this.doc.head, 'SOUR')?.value ?? '') || [...this.index.people.values()].some((p) => child(child(p, 'NAME'), '_MARNM'));
  }

  private create(facts: Facts): string {
    const id = this.doc.freeXref('I');
    this.doc.addRecord('INDI', id);
    this.cache = undefined;
    this.write(id, { sex: '', ...facts });
    return id;
  }

  private write(id: string, facts: Facts): void {
    const person = this.node(id);
    if (facts.name || facts.maiden !== undefined) this.writeName(id, facts.name || undefined, facts.maiden);
    if (facts.sex !== undefined && (facts.sex || undefined) !== (child(person, 'SEX') && this.sex(id))) {
      this.setChild(person, 'SEX', facts.sex ? facts.sex.toUpperCase() : 'U', PERSON_ORDER);
    }
    this.writeEvent(person, 'BIRT', facts.born, facts.birthplace);
    this.writeEvent(person, 'DEAT', facts.died, facts.deathplace);
    if (facts.note) this.doc.setText(this.insertOrdered(person, makeNode('NOTE'), PERSON_ORDER), facts.note);
    this.stamp(person);
    this.cache = undefined;
  }

  private writeEvent(person: Node, tag: 'BIRT' | 'DEAT', date: string | undefined, place: string | undefined): void {
    if (date === undefined && place === undefined) return;
    const event = child(person, tag) ?? this.insertOrdered(person, makeNode(tag), PERSON_ORDER);
    if (date !== undefined) {
      const old = child(event, 'DATE');
      // Keep wording such as EST or CAL, which we show as "about", when nothing really changes.
      const isSame = date !== '' && old !== undefined && dateFromGedcom(this.doc.text(old)) === date;
      if (!isSame) this.setChild(event, 'DATE', date === '' || date === 'unknown' ? '' : dateToGedcom(date, this.doc.v7), EVENT_ORDER);
      if (tag === 'DEAT') this.doc.setValue(event, date === 'unknown' ? 'Y' : date === '' ? '' : event.value);
    }
    if (place !== undefined) this.setChild(event, 'PLAC', place, EVENT_ORDER);
    if (event.children.length === 0 && event.value.trim() === '') this.doc.remove(person, event);
  }

  private noteNodes(id: string): Node[] {
    return childrenOf(this.node(id), 'NOTE', 'SNOTE').filter((n) => this.noteText(n) !== '');
  }

  private noteText(node: Node): string {
    const shared = pointerOf(node);
    return this.doc.text(shared === undefined ? node : this.doc.record(shared));
  }

  private editNote(id: string, number: number, text: string): void {
    const node = this.noteNodes(id)[number - 1];
    if (!node) throw new RidniaError(`${this.label(id)} has no note number ${number}.`);
    if (text.trim() === '') this.doc.remove(this.node(id), node);
    else if (pointerOf(node) !== undefined) throw new RidniaError('This note is shared with other records, so it cannot be changed here. Add a new note instead.');
    else this.doc.setText(node, text.trim());
    this.stamp(this.node(id));
  }

  private setMe(id: string): void {
    this.setChild(this.doc.head, ME, pointerTo(id), []);
  }

  private setChild(parent: Node, tag: string, value: string, order: string[]): void {
    const node = child(parent, tag);
    if (value === '') {
      if (node) this.doc.remove(parent, node);
    } else if (tag === ME || (tag === 'DATE' && value.startsWith('@#D'))) {
      // A pointer or a calendar, made by Ridnia itself. Anything typed is text and gets escaped, or it could pass for lines of the file.
      this.doc.setValue(node ?? this.insertOrdered(parent, makeNode(tag), order), value);
    } else {
      this.doc.setText(node ?? this.insertOrdered(parent, makeNode(tag), order), value);
    }
  }

  /** Insert after the last line that comes before this kind in the usual order; unknown kinds go last. */
  private insertOrdered(parent: Node, node: Node, order: string[]): Node {
    const rank = order.indexOf(node.tag);
    const at = rank === -1 ? parent.children.length : parent.children.findLastIndex((c) => order.includes(c.tag) && order.indexOf(c.tag) <= rank) + 1;
    return this.doc.insert(parent, node, at);
  }

  /** Keep the "last changed" date true in files that have one. */
  private stamp(record: Node): void {
    const changed = child(record, 'CHAN');
    if (!changed) return;
    const now = new Date();
    const date = dateToGedcom(now.toISOString().slice(0, 10), this.doc.v7);
    this.setChild(changed, 'DATE', date, EVENT_ORDER);
    const time = child(child(changed, 'DATE'), 'TIME');
    if (time) this.doc.setValue(time, now.toISOString().slice(11, 19) + (this.doc.v7 ? 'Z' : ''));
  }

  // ---- family records ----

  private familiesOf(id: string): Family[] {
    return (this.index.partnerIn.get(id) ?? []).map((f) => this.index.families.get(f)!);
  }

  private birthFamily(id: string): Family | undefined {
    const first = this.index.childIn.get(id)?.[0];
    return first && this.index.families.get(first.family);
  }

  private birthChildren(family: Family): string[] {
    return family.children.filter((c) => this.birthFamily(c)?.id === family.id);
  }

  /** The family with exactly these partners. */
  private familyOf(partners: string[]): Family | undefined {
    return this.familiesOf(partners[0]!).find((f) => f.partners.length === partners.length && partners.every((p) => f.partners.includes(p)));
  }

  private createFamily(partners: string[]): string {
    const id = this.doc.freeXref('F');
    this.doc.addRecord('FAM', id);
    this.cache = undefined;
    partners.forEach((p) => this.addPartner(id, p));
    return id;
  }

  private addPartner(family: string, id: string): void {
    const { node, partners } = this.index.families.get(family)!;
    const taken = (tag: string) => child(node, tag);
    const role = this.sex(id) === 'f' ? 'WIFE' : this.sex(id) === 'm' ? 'HUSB' : taken('HUSB') ? 'WIFE' : 'HUSB';
    const other = role === 'HUSB' ? 'WIFE' : 'HUSB';
    const sitting = taken(role);
    // There is one place for each. Somebody of unknown sex gives way, and a couple of the same sex takes both.
    if (sitting && !taken(other) && partners[0] !== undefined && this.sex(partners[0]) === undefined) {
      this.doc.remove(node, sitting);
      this.insertOrdered(node, makeNode(other, sitting.value), FAMILY_ORDER);
    }
    this.insertOrdered(node, makeNode(taken(role) ? other : role, pointerTo(id)), FAMILY_ORDER);
    this.insertOrdered(this.node(id), makeNode('FAMS', pointerTo(family)), PERSON_ORDER);
    this.familyChanged(node, id);
  }

  /** Make this the family of birth. A child who had one moves, along with whatever is recorded under the links. */
  private addChild(family: string, id: string): void {
    const old = this.birthFamily(id);
    const { node } = this.index.families.get(family)!;
    const person = this.node(id);
    const listed = old && childrenOf(old.node, 'CHIL').find((c) => pointerOf(c) === id);
    if (listed) this.doc.remove(old.node, listed);
    this.insertOrdered(node, listed ?? makeNode('CHIL', pointerTo(id)), FAMILY_ORDER);

    const link = old && childrenOf(person, 'FAMC').find((c) => pointerOf(c) === old.id);
    const first = person.children.findIndex((c) => c.tag === 'FAMC');
    if (link) this.doc.setValue(link, pointerTo(family));
    else if (first === -1) this.insertOrdered(person, makeNode('FAMC', pointerTo(family)), PERSON_ORDER);
    else this.doc.insert(person, makeNode('FAMC', pointerTo(family)), first);
    if (old) this.stamp(old.node);
    this.familyChanged(node, id);
  }

  private removeChild(family: string, id: string): void {
    const { node } = this.index.families.get(family)!;
    for (const link of childrenOf(node, 'CHIL')) if (pointerOf(link) === id) this.doc.remove(node, link);
    for (const link of childrenOf(this.node(id), 'FAMC')) if (pointerOf(link) === family) this.doc.remove(this.node(id), link);
    this.familyChanged(node, id);
  }

  private familyChanged(family: Node, person: string): void {
    this.stamp(family);
    this.stamp(this.node(person));
    this.cache = undefined;
  }

  /** A family of one says nothing, so drop it, unless something else is recorded there, such as a wedding. */
  private pruneFamily(id: string): void {
    const family = this.index.families.get(id);
    const isBare = family?.node.children.every((c) => BARE_FAMILY.has(c.tag));
    if (family && isBare && family.partners.length + family.children.length <= 1) this.removeRecord(id);
  }

  private removeRecord(id: string): void {
    this.doc.removeRecord(id);
    this.cache = undefined;
  }

  private isOwnAncestor(id: string): boolean {
    const seen = new Set<string>();
    const queue = [...this.parents(id)];
    for (let p = queue.pop(); p !== undefined; p = queue.pop()) {
      if (p === id) return true;
      if (seen.has(p)) continue;
      seen.add(p);
      queue.push(...this.parents(p));
    }
    return false;
  }

  private get index(): Index {
    if (this.cache) return this.cache;
    const index: Index = { people: new Map(), families: new Map(), childIn: new Map(), partnerIn: new Map() };
    for (const r of this.doc.records) {
      if (r.xref === undefined) continue;
      if (r.tag === 'INDI') index.people.set(r.xref, r);
      if (r.tag === 'FAM') index.families.set(r.xref, { id: r.xref, node: r, partners: [], children: [] });
    }
    const add = (list: string[], id: string | undefined) => {
      if (id !== undefined && index.people.has(id) && !list.includes(id)) list.push(id);
    };
    for (const f of index.families.values()) {
      for (const tag of ['HUSB', 'WIFE']) for (const link of childrenOf(f.node, tag)) add(f.partners, pointerOf(link));
      for (const link of childrenOf(f.node, 'CHIL')) add(f.children, pointerOf(link));
    }
    // Links are written on both sides. Some files have only one of them, and that is enough.
    for (const [id, person] of index.people) {
      for (const link of childrenOf(person, 'FAMS')) add(index.families.get(pointerOf(link) ?? '')?.partners ?? [], id);
      for (const link of childrenOf(person, 'FAMC')) add(index.families.get(pointerOf(link) ?? '')?.children ?? [], id);
    }
    for (const f of index.families.values()) {
      for (const p of f.partners) index.partnerIn.set(p, [...(index.partnerIn.get(p) ?? []), f.id]);
    }
    for (const f of index.families.values()) {
      for (const c of f.children) {
        const link = childrenOf(index.people.get(c), 'FAMC').find((n) => pointerOf(n) === f.id);
        const pedigree = child(link, 'PEDI')?.value.trim().toLowerCase();
        const list = index.childIn.get(c) ?? [];
        list.push({ family: f.id, ...(pedigree && pedigree !== 'birth' ? { pedigree } : {}) });
        index.childIn.set(c, list);
      }
    }
    for (const [id, list] of index.childIn) {
      const order = childrenOf(index.people.get(id), 'FAMC').map(pointerOf);
      list.sort((a, b) => Number(a.pedigree !== undefined) - Number(b.pedigree !== undefined) || order.indexOf(a.family) - order.indexOf(b.family));
    }
    this.cache = index;
    return index;
  }
}
