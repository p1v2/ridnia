import { child, childrenOf, makeNode, pointerOf, pointerTo, type Gedcom, type Node } from './gedcom.ts';

/** Where a fact comes from. Everything but the title is optional. */
export interface SourceInput {
  /** What the source is called, or the id of one already in the file, such as "S3". */
  title: string;
  author?: string;
  /** The archive, library or person who keeps it. */
  archive?: string;
  /** How it is found there: "ф. 127, оп. 1012, спр. 345". */
  callNumber?: string;
  /** Where in the source the fact stands: "арк. 12 зв., запис 7". */
  page?: string;
  /** The words of the source about this fact. */
  quote?: string;
  url?: string;
}

export interface SourceRecord {
  id: string;
  title: string;
  author?: string;
  archive?: string;
  callNumber?: string;
  /** How many facts in the file point to it. */
  cited: number;
}

const same = (a: string, b: string) => a.normalize('NFC').toLowerCase().replaceAll(/\s+/g, ' ').trim() === b.normalize('NFC').toLowerCase().replaceAll(/\s+/g, ' ').trim();

function read(doc: Gedcom, record: Node): Omit<SourceRecord, 'cited'> {
  const held = child(record, 'REPO');
  const [author, archive, callNumber] = [doc.text(child(record, 'AUTH')), doc.text(child(doc.record(pointerOf(held)), 'NAME')), doc.text(child(held, 'CALN'))];
  return {
    id: record.xref!,
    title: doc.text(childrenOf(record, 'TITL', 'ABBR')[0]) || '(no title)',
    ...(author ? { author } : {}),
    ...(archive ? { archive } : {}),
    ...(callNumber ? { callNumber } : {}),
  };
}

export function listSources(doc: Gedcom): SourceRecord[] {
  const count = new Map<string, number>();
  const visit = (node: Node) => {
    const id = node.tag === 'SOUR' ? pointerOf(node) : undefined;
    if (id !== undefined) count.set(id, (count.get(id) ?? 0) + 1);
    node.children.forEach(visit);
  };
  doc.records.forEach((r) => r.children.forEach(visit));
  return doc.records.filter((r) => r.tag === 'SOUR' && r.xref !== undefined).map((r) => ({ ...read(doc, r), cited: count.get(r.xref!) ?? 0 }));
}

/** The record for a source: by id, or by title and call number, so that one book is described once. */
export function findSource(doc: Gedcom, source: Pick<SourceInput, 'title' | 'callNumber'>): string | undefined {
  const byId = doc.record(source.title.replaceAll('@', ''));
  if (byId?.tag === 'SOUR') return byId.xref;
  return listSources(doc).find((s) => same(s.title, source.title) && (!source.callNumber || !s.callNumber || same(s.callNumber, source.callNumber)))?.id;
}

function add(doc: Gedcom, parent: Node, tag: string, text: string, at?: number): Node {
  const node = doc.insert(parent, makeNode(tag), at);
  doc.setText(node, text);
  return node;
}

function recordFor(doc: Gedcom, source: SourceInput): string {
  let id = findSource(doc, source);
  if (id === undefined) {
    id = doc.freeXref('S');
    add(doc, doc.addRecord('SOUR', id), 'TITL', source.title);
  }
  const record = doc.record(id)!;
  // Complete what the record lacks; never overwrite what somebody else wrote there.
  if (source.author && !child(record, 'AUTH')) add(doc, record, 'AUTH', source.author, 0);
  if (source.archive || source.callNumber) {
    let held = child(record, 'REPO');
    if (!held) {
      const known = doc.records.find((r) => r.tag === 'REPO' && r.xref !== undefined && same(doc.text(child(r, 'NAME')), source.archive ?? ''));
      let keeper = known?.xref;
      if (keeper === undefined && source.archive) {
        keeper = doc.freeXref('R');
        add(doc, doc.addRecord('REPO', keeper), 'NAME', source.archive);
      }
      held = doc.insert(record, makeNode('REPO', keeper === undefined ? (doc.v7 ? '@VOID@' : '') : pointerTo(keeper)));
    }
    if (source.callNumber && !child(held, 'CALN')) add(doc, held, 'CALN', source.callNumber);
  }
  return id;
}

/** Say that `fact`, a line such as BIRT or a whole person, comes from a source. */
export function cite(doc: Gedcom, fact: Node, source: SourceInput): string {
  const id = recordFor(doc, source);
  const page = source.page?.trim() ?? '';
  // The same place in the same source is one citation, which can be completed later.
  const known = childrenOf(fact, 'SOUR').find((c) => pointerOf(c) === id && (page === '' || doc.text(child(c, 'PAGE')) === '' || same(doc.text(child(c, 'PAGE')), page)));
  const citation = known ?? doc.insert(fact, makeNode('SOUR', pointerTo(id)));
  if (page && !child(citation, 'PAGE')) add(doc, citation, 'PAGE', page, 0);
  if (source.quote) {
    const data = child(citation, 'DATA') ?? doc.insert(citation, makeNode('DATA'));
    if (!childrenOf(data, 'TEXT').some((t) => same(doc.text(t), source.quote!))) add(doc, data, 'TEXT', source.quote);
  }
  // GEDCOM has no line for the address of a scan; a note is the place that every program shows.
  if (source.url && !childrenOf(citation, 'NOTE').some((n) => doc.text(n).includes(source.url!))) add(doc, citation, 'NOTE', source.url);
  return id;
}

/** Remove the citations of a source under a fact. The source itself stays in the file. */
export function uncite(doc: Gedcom, fact: Node, id: string): boolean {
  const found = childrenOf(fact, 'SOUR').filter((c) => pointerOf(c) === id);
  found.forEach((c) => doc.remove(fact, c));
  return found.length > 0;
}
