import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { RidniaError } from './errors.ts';
import { decodeGedcom } from './gedcom.ts';
import { Tree, type LivingRule } from './tree.ts';

const KEEP = 100;
const SNAPSHOT = /^(\d+)-([0-9a-f]{12})\.ged$/;
const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex').slice(0, 12);

/** RIDNIA_FILE, else family.ged in the current folder if there is one, else family.ged in the home folder. */
export function defaultFile(): string {
  const chosen = process.env.RIDNIA_FILE?.trim();
  // An installer that got no answer may leave its placeholder, "${...}", in place of a path.
  if (chosen && !chosen.includes('${')) return chosen;
  return existsSync('family.ged') ? 'family.ged' : join(homedir(), 'family.ged');
}

/**
 * A tree in a GEDCOM file. Every call reads the file again, so edits made by other programs in between are never lost,
 * and every change is all-or-nothing and can be undone.
 */
export class Family {
  readonly file: string;
  private readonly living: LivingRule;

  /** `living` says what the trees and messages tell about people who may be alive. It does not change what is saved. */
  constructor(file = defaultFile(), options: { living?: LivingRule } = {}) {
    const path = resolve(file.replace(/^~(?=$|[\\/])/, homedir()));
    this.file = existsSync(path) ? realpathSync(path) : path;
    this.living = options.living ?? 'show';
  }

  read(): Tree {
    return this.parse(this.bytes());
  }

  /**
   * Apply a change. If it throws or would break the tree, the file stays as it was. If another program changes the file
   * meanwhile, the change is made again on the new state, so `apply` must do nothing but change the tree it gets.
   */
  change<T>(apply: (tree: Tree) => T): { result: T; tree: Tree; warnings: string[] } {
    const before = this.bytes();
    const known = new Set(this.parse(before).check().map((p) => p.key));
    const tree = this.parse(before);
    const result = apply(tree);
    const fresh = tree.check().filter((p) => !known.has(p.key));
    const broken = fresh.filter((p) => p.level === 'error');
    if (broken.length > 0) throw new RidniaError(`Nothing was changed, because this would break the tree: ${broken.map((p) => p.message).join(' ')}`);
    if (hash(this.bytes()) !== hash(before)) return this.change(apply);
    this.replace(before, tree.toString());
    return { result, tree, warnings: fresh.map((p) => p.message) };
  }

  /** Take back the last change. Refuses if the file was edited by something else since, unless forced. */
  undo(force = false): { restored: string[]; removed: string[]; changed: string[] } {
    const last = this.snapshots().at(-1);
    if (!last) throw new RidniaError('There is nothing to undo.');
    const current = this.bytes();
    if (hash(current) !== last.after && !force) {
      throw new RidniaError('The file was edited outside Ridnia after the last change. Undoing would lose that edit, so nothing was done.');
    }
    const path = join(this.historyDir, last.name);
    const previous = readFileSync(path);
    const [now, then] = [this.parse(current), this.parse(previous)];
    if (previous.length === 0) rmSync(this.file);
    else this.write(previous);
    rmSync(path);

    const facts = (t: Tree, id: string) => JSON.stringify([t.get(id), t.parents(id), t.partners(id), t.children(id)]);
    const same = (id: string) => facts(now, id) === facts(then, id);
    const ids = (a: Tree, b: Tree) => a.all().filter((p) => !b.has(p.id)).map((p) => a.label(p.id));
    return {
      restored: ids(then, now),
      removed: ids(now, then),
      changed: then.all().filter((p) => now.has(p.id) && !same(p.id)).map((p) => then.label(p.id)),
    };
  }

  private get historyDir(): string {
    return join(dirname(this.file), `.${basename(this.file)}.history`);
  }

  private snapshots(): { name: string; number: number; after: string }[] {
    if (!existsSync(this.historyDir)) return [];
    return readdirSync(this.historyDir)
      .flatMap((name) => {
        const m = SNAPSHOT.exec(name);
        return m ? [{ name, number: Number(m[1]), after: m[2]! }] : [];
      })
      .sort((a, b) => a.number - b.number);
  }

  private replace(before: Uint8Array, after: string): void {
    if (before.length > 0 && after === decodeGedcom(before)) return;
    const snapshots = this.snapshots();
    mkdirSync(this.historyDir, { recursive: true });
    const number = String((snapshots.at(-1)?.number ?? 0) + 1).padStart(6, '0');
    writeFileSync(join(this.historyDir, `${number}-${hash(after)}.ged`), before, { mode: 0o600 });
    this.write(after);
    for (const old of snapshots.slice(0, Math.max(0, snapshots.length + 1 - KEEP))) rmSync(join(this.historyDir, old.name));
  }

  private parse(bytes: Uint8Array): Tree {
    const tree = Tree.parse(decodeGedcom(bytes));
    tree.living = this.living;
    return tree;
  }

  private bytes(): Uint8Array {
    return existsSync(this.file) ? readFileSync(this.file) : new Uint8Array();
  }

  private write(text: string | Uint8Array): void {
    const temporary = `${this.file}.${process.pid}.tmp`;
    // A family file is private, so a new one is for its owner only, and an old one keeps its permissions.
    writeFileSync(temporary, text, { mode: existsSync(this.file) ? statSync(this.file).mode & 0o777 : 0o600 });
    renameSync(temporary, this.file);
  }
}
