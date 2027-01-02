import { RidniaError } from './errors.ts';

/** One GEDCOM line and the lines below it. */
export interface Node {
  level: number;
  tag: string;
  /** The value as written in the file, on this line only. Use Gedcom.text for the whole decoded text. */
  value: string;
  xref?: string;
  children: Node[];
  /** Lines without a level number that followed this one. Some programs, MyHeritage among them, break long text this way. */
  loose?: string;
  /** The exact source, kept until the node is changed, so that everything untouched is written back byte for byte. */
  raw?: string;
}

// A value may hold U+2028 and U+2029, which "." leaves out: only CR and LF end a line in GEDCOM.
const LINE = /^\s*(\d{1,2})\s+(?:@([^@\s][^@]*)@\s+)?([A-Z_][A-Z0-9_]*)(?: ([^]*))?$/;
const NEW_FILE = `0 HEAD
1 SOUR ridnia
2 NAME Ridnia
1 SUBM @U1@
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @U1@ SUBM
1 NAME Ridnia user
0 TRLR
`;

export const pointerTo = (id: string) => `@${id}@`;

/** The id a value points to, if it is a pointer. "@#DJULIAN@ ..." is a calendar and "@VOID@" points nowhere. */
export function pointerOf(node: Node | undefined): string | undefined {
  const id = /^\s*@([^@#][^@]*)@\s*$/.exec(node?.value ?? '')?.[1];
  return id === 'VOID' ? undefined : id;
}

export const child = (node: Node | undefined, tag: string) => node?.children.find((c) => c.tag === tag);
export const childrenOf = (node: Node | undefined, ...tags: string[]) => node?.children.filter((c) => tags.includes(c.tag)) ?? [];

export function makeNode(tag: string, value = '', children: Node[] = []): Node {
  return { level: 0, tag, value, children };
}

/** Read bytes as text. GEDCOM is UTF-8 today; UTF-16 was allowed before. */
export function decodeGedcom(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : undefined;
  try {
    return new TextDecoder(utf16 ?? 'utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new RidniaError('This GEDCOM file is not UTF-8 or UTF-16 (older programs write ANSEL or ANSI). Export it again as UTF-8.');
  }
}

/** A GEDCOM 5.5.x or 7.0 file that can be changed in place without disturbing the rest of it. */
export class Gedcom {
  readonly records: Node[] = [];
  private bom = '';
  private eol = '\n';
  private changed = false;
  private byXref: Map<string, Node> | undefined;

  static parse(text: string): Gedcom {
    const doc = new Gedcom();
    if (text.startsWith('\uFEFF')) doc.bom = '\uFEFF';
    const body = text.slice(doc.bom.length) || NEW_FILE;
    doc.eol = /\r\n|\n|\r/.exec(body)?.[0] ?? '\n';

    const stack: Node[] = [];
    for (const m of body.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)) {
      const raw = m[0];
      if (raw === '') continue;
      const line = LINE.exec(m[1]!);
      const level = Number(line?.[1]);
      if (!line || level > stack.length) {
        const previous = stack.at(-1);
        if (!previous) throw new RidniaError('This does not look like a GEDCOM file.');
        previous.raw += raw;
        if (m[1]!.trim() !== '') previous.loose = `${previous.loose ?? ''}\n${m[1]}`;
        continue;
      }
      const node: Node = { level, tag: line[3]!, value: line[4] ?? '', children: [], raw };
      if (line[2] !== undefined) node.xref = line[2];
      if (doc.records.length === 0 && node.tag !== 'HEAD') throw new RidniaError('This does not look like a GEDCOM file.');
      stack.length = level;
      (level === 0 ? doc.records : stack[level - 1]!.children).push(node);
      stack.push(node);
    }
    return doc;
  }

  toString(): string {
    // Text that Ridnia adds is UTF-8, so an old file that says otherwise has to say UTF-8 now.
    const charset = child(this.records[0], 'CHAR');
    if (this.changed && charset && charset.value.trim() !== 'UTF-8') this.setValue(charset, 'UTF-8');
    const out: string[] = [];
    const write = (node: Node) => {
      // Only the last line of the original file can lack a line ending, and it may no longer be the last.
      if (out.length > 0 && !/^[\r\n]$/.test(out.at(-1)!.at(-1)!)) out.push(this.eol);
      out.push(node.raw ?? `${node.level}${node.xref ? ` @${node.xref}@` : ''} ${node.tag}${node.value === '' ? '' : ` ${node.value}`}${this.eol}`);
      node.children.forEach(write);
    };
    this.records.forEach(write);
    return this.bom + out.join('');
  }

  /** Whether both hold the same lines, whatever they look like in the file. */
  equals(other: Gedcom): boolean {
    const same = (a: Node[], b: Node[]): boolean =>
      a.length === b.length && a.every((x, i) => x.tag === b[i]!.tag && x.value === b[i]!.value && x.xref === b[i]!.xref && x.loose === b[i]!.loose && same(x.children, b[i]!.children));
    return same(this.records, other.records);
  }

  record(xref: string | undefined): Node | undefined {
    this.byXref ??= new Map(this.records.flatMap((r) => (r.xref === undefined ? [] : [[r.xref, r]])));
    return xref === undefined ? undefined : this.byXref.get(xref);
  }

  get head(): Node {
    return this.records[0]!;
  }

  /** GEDCOM 7 differs in escaping, long lines, calendars and the case of some values. */
  get v7(): boolean {
    return child(child(this.head, 'GEDC'), 'VERS')?.value.trim().startsWith('7') ?? false;
  }

  /** The whole decoded text of a node, with continuation lines joined. */
  text(node: Node | undefined): string {
    if (!node) return '';
    const own = (n: Node) => n.value + (n.loose ?? '');
    const all = childrenOf(node, 'CONT', 'CONC').reduce((text, c) => text + (c.tag === 'CONT' ? '\n' : '') + own(c), own(node));
    return (this.v7 ? all.replaceAll(/(^|\n)@@/g, '$1@') : all.replaceAll('@@', '@')).trim();
  }

  setText(node: Node, text: string): void {
    node.children = node.children.filter((c) => c.tag !== 'CONT' && c.tag !== 'CONC');
    const more: Node[] = [];
    // Reading trims too. Before an @, a space would keep it from being escaped.
    text.trim().split(/\r\n|[\n\r\u2028\u2029]/).forEach((line, i) => {
      const [first, ...rest] = this.v7 ? [line.replace(/^@/, '@@')] : splitLine(line.replaceAll('@', '@@'));
      if (i === 0) this.setValue(node, first!);
      else more.push(makeNode('CONT', first));
      for (const part of rest) more.push(makeNode('CONC', part));
    });
    more.forEach((n, i) => this.insert(node, n, i));
  }

  setValue(node: Node, value: string): void {
    if (/[\r\n]/.test(value)) throw new Error('A value cannot hold a line break; use setText.');
    if (node.value === value && node.loose === undefined) return;
    node.value = value;
    this.touch(node);
  }

  setTag(node: Node, tag: string): void {
    node.tag = tag;
    this.touch(node);
  }

  insert(parent: Node, node: Node, at = parent.children.length): Node {
    const place = (n: Node, level: number) => {
      n.level = level;
      delete n.raw;
      n.children.forEach((c) => place(c, level + 1));
    };
    // A node that moves between records of the same level keeps its exact source.
    if (node.raw === undefined || node.level !== parent.level + 1) place(node, parent.level + 1);
    parent.children.splice(at, 0, node);
    this.changed = true;
    return node;
  }

  remove(parent: Node, node: Node): void {
    parent.children.splice(parent.children.indexOf(node), 1);
    this.changed = true;
  }

  /** Add a record after the last one of its kind. The first family goes after the people, anything else at the end of the file. */
  addRecord(tag: string, xref: string): Node {
    const node: Node = { level: 0, tag, value: '', xref, children: [] };
    let at = this.records.findLastIndex((r) => r.tag === tag);
    if (at === -1 && tag === 'FAM') at = this.records.findLastIndex((r) => r.tag === 'INDI');
    if (at === -1) at = this.records.findLastIndex((r) => r.tag !== 'TRLR');
    this.records.splice(at + 1, 0, node);
    this.byXref = undefined;
    this.changed = true;
    return node;
  }

  /** Remove a record together with every pointer to it. */
  removeRecord(xref: string): void {
    this.records.splice(this.records.findIndex((r) => r.xref === xref), 1);
    this.byXref = undefined;
    this.eachPointer(xref, (node, parent) => this.remove(parent, node));
    this.changed = true;
  }

  repoint(from: string, to: string): void {
    this.eachPointer(from, (node) => this.setValue(node, pointerTo(to)));
  }

  freeXref(prefix: string): string {
    const used = new Set(this.records.map((r) => r.xref));
    const numbers = [...used].map((x) => new RegExp(`^${prefix}(\\d+)$`).exec(x ?? '')?.[1]).map(Number).filter(Number.isSafeInteger);
    return `${prefix}${numbers.reduce((a, b) => Math.max(a, b), 0) + 1}`;
  }

  private eachPointer(xref: string, use: (node: Node, parent: Node) => void): void {
    const visit = (parent: Node) => {
      for (const node of [...parent.children]) {
        if (pointerOf(node) === xref) use(node, parent);
        else visit(node);
      }
    };
    this.records.forEach(visit);
  }

  private touch(node: Node): void {
    delete node.raw;
    delete node.loose;
    this.changed = true;
  }
}

/** GEDCOM 5.5.1 limits a line to 255 characters. Never split next to a space, which readers trim, or inside "@@". */
function splitLine(line: string): string[] {
  const parts: string[] = [];
  const chars = [...line];
  let start = 0;
  while (chars.length - start > 200) {
    let cut = start + 200;
    while (cut > start && (/\s/.test(chars[cut - 1]!) || /\s/.test(chars[cut]!) || chars[cut] === '@')) cut--;
    if (cut === start) cut = start + 200; // Nothing but spaces: no place is better than another.
    parts.push(chars.slice(start, cut).join(''));
    start = cut;
  }
  parts.push(chars.slice(start).join(''));
  return parts;
}
