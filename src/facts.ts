import { dateFromGedcom } from './dates.ts';
import { child, childrenOf, pointerOf, type Gedcom, type Node } from './gedcom.ts';

const LABELS: Record<string, string> = {
  BIRT: 'other birth', DEAT: 'other death',
  ADOP: 'adoption', ASSO: 'associate', BAPM: 'baptism', BURI: 'burial', CAST: 'caste', CAUS: 'cause', CENS: 'census', CHR: 'christening',
  CONF: 'confirmation', CREM: 'cremation', DSCR: 'description', EDUC: 'education', EMIG: 'emigration', EVEN: 'event', FACT: 'fact',
  GRAD: 'graduation', IMMI: 'immigration', NATI: 'nationality', NATU: 'naturalization', NICK: 'nickname', OBJE: 'media', OCCU: 'occupation',
  PROB: 'probate', PROP: 'property', RELI: 'religion', RESI: 'residence', RETI: 'retirement', SOUR: 'source', TITL: 'title', WILL: 'will',
  ENGA: 'engagement', MARR: 'marriage', DIV: 'divorce', NOTE: 'note', SNOTE: 'note',
};

/** Links and bookkeeping that say nothing about a person, and everything that has a field of its own. */
const SILENT = new Set([
  'NAME', 'SEX', 'NOTE', 'SNOTE', 'FAMC', 'FAMS', 'CHAN', 'CREA', 'RIN', 'RFN', 'AFN', 'REFN', 'UID', '_UID', '_UPD', 'EXID', 'RESN', 'SUBM', 'ANCI', 'DESI', '_RIDNIA_HELD',
]);

const label = (tag: string) => LABELS[tag] ?? tag.toLowerCase().replace(/^_/, '');
/** Written without a regular expression for the spaces around a line break, which takes forever on a long run of spaces. */
const oneLine = (s: string) => s.split('\n').map((line) => line.trim()).filter(Boolean).join(' ');
const short = (s: string, limit = 400) => (s.length > limit ? `${s.slice(0, limit)}…` : s);

/** How to write a person who is mentioned in somebody else's record. */
type NameOf = (id: string) => string;

/** One line about an event, attribute, source or picture: "occupation: smith; 1920; Poltava; source: Census [S1]; p. 4". */
export function describe(doc: Gedcom, node: Node, nameOf: NameOf): string {
  const parts: string[] = [];
  const target = pointerOf(node);
  const record = doc.record(target);
  if (record?.tag === 'INDI') {
    parts.push(nameOf(target!));
  } else if (record) {
    const title = childrenOf(record, 'TITL', 'ABBR', 'NAME', 'FILE')[0];
    parts.push((doc.text(title) || doc.text(record)) + (record.tag === 'SOUR' ? ` [${target}]` : ''));
  } else if (doc.text(node) && doc.text(node) !== 'Y') {
    parts.push(doc.text(node));
  }
  for (const tag of node.tag === 'OBJE' ? ['TITL', 'FILE'] : ['TITL', 'DATE', 'PLAC', 'PAGE', 'CAUS', 'AGNC']) {
    const text = doc.text(child(node, tag));
    if (text) parts.push(tag === 'DATE' ? dateFromGedcom(text) : text);
  }
  for (const text of childrenOf(child(node, 'DATA'), 'TEXT')) parts.push(`"${short(doc.text(text), 150)}"`);
  for (const sub of childrenOf(node, 'NOTE', 'SNOTE', 'SOUR')) parts.push(describe(doc, sub, nameOf));
  const type = doc.text(child(node, 'TYPE'));
  return `${label(node.tag)}${type ? ` (${type})` : ''}: ${short(oneLine(parts.join('; '))) || 'yes'}`;
}

/** Everything in a person's record that has no field of its own, so that nothing in the file is hidden from the reader. */
export function otherFacts(doc: Gedcom, person: Node, nameOf: NameOf): string[] {
  const facts: string[] = [];
  for (const node of person.children) {
    if (SILENT.has(node.tag)) continue;
    const isMain = (node.tag === 'BIRT' || node.tag === 'DEAT') && child(person, node.tag) === node;
    if (!isMain) {
      facts.push(describe(doc, node, nameOf));
      continue;
    }
    // Date and place have fields of their own; the rest of the main birth or death is told here.
    for (const sub of node.children) {
      const isNote = sub.tag === 'NOTE' || sub.tag === 'SNOTE';
      if (['DATE', 'PLAC', 'TYPE'].includes(sub.tag) || (SILENT.has(sub.tag) && !isNote)) continue;
      facts.push(`${node.tag === 'BIRT' ? 'birth' : 'death'} ${describe(doc, sub, nameOf)}`);
    }
  }
  return facts;
}
