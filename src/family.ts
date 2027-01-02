import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { RidniaError } from './errors.ts';
import { decodeGedcom } from './gedcom.ts';
import { Tree, type LivingRule } from './tree.ts';

const KEEP = 100;
const SNAPSHOT = /^(undone-)?(\d+)-([0-9a-f]{12})(-mcp)?\.ged$/;
const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex').slice(0, 12);

/** RIDNIA_FILE, else family.ged in the current folder if there is one, else family.ged in the home folder. */
export function defaultFile(): string {
  const chosen = process.env.RIDNIA_FILE?.trim();
  // An installer that got no answer may leave its placeholder, "${...}", in place of a path.
  if (chosen && !chosen.includes('${')) return chosen;
  return existsSync('family.ged') ? 'family.ged' : join(homedir(), 'family.ged');
}

/** A state the file once had, kept in the history folder. */
interface Snapshot {
  name: string;
  /** Counts up through the whole folder. */
  number: number;
  /** Hash of the state that took its place. Going back is safe only while that is what the file holds. */
  next: string;
  mcp: boolean;
}

/** People that taking a step back or forward brought back, took out or changed. */
export interface Reverted {
  restored: string[];
  removed: string[];
  changed: string[];
}

/**
 * A tree in a GEDCOM file. Every call reads the file again, so edits made by other programs in between are never lost,
 * and every change is all-or-nothing and can be undone.
 */
export class Family {
  readonly file: string;
  private readonly living: LivingRule;
  private readonly mcp: boolean;

  /**
   * `living` says what the trees and messages tell about people who may be alive. It does not change what is saved, except that
   * somebody whose details were held back stays marked so until the owner confirms. `mcp` is for changes that an AI asks for: it can
   * only take back changes of that kind.
   */
  constructor(file = defaultFile(), options: { living?: LivingRule; mcp?: boolean } = {}) {
    const path = resolve(file.replace(/^~(?=$|[\\/])/, homedir()));
    this.file = existsSync(path) ? realpathSync(path) : path;
    this.living = options.living ?? 'show';
    this.mcp = options.mcp ?? false;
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
    const old = this.parse(before);
    const known = new Set(old.check().map((p) => p.key));
    const tree = this.parse(before);
    const result = apply(tree);
    const held = tree.keepHidden(old);
    const fresh = tree.check().filter((p) => !known.has(p.key));
    const broken = fresh.filter((p) => p.level === 'error');
    if (broken.length > 0) throw new RidniaError(`Nothing was changed, because this would break the tree: ${broken.map((p) => p.message).join(' ')}`);
    if (hash(this.bytes()) !== hash(before)) return this.change(apply);
    const after = tree.toString();
    if (before.length === 0 || after !== decodeGedcom(before)) {
      if (!tree.equals(Tree.parse(after))) {
        throw new RidniaError('Nothing was changed, because the file would not read back the same. This is a mistake in Ridnia; please report it at https://github.com/p1v2/ridnia/issues.');
      }
      this.keep(before, { next: hash(after), mcp: this.mcp, undone: false });
      this.write(after);
    }
    return { result, tree, warnings: [...fresh.map((p) => p.message), ...held] };
  }

  /** Take back the last change. Refuses if the file was edited by something else since, unless forced. Nothing is lost: see redo. */
  undo(force = false): Reverted {
    const last = this.snapshots(false).at(-1);
    if (!last) throw new RidniaError('There is nothing to undo.');
    if (this.mcp && !last.mcp) {
      throw new RidniaError('The last change was made on the command line or by an older version of Ridnia. Only the user can take it back, with "ridnia undo".');
    }
    if (hash(this.bytes()) !== last.next && !force) {
      throw new RidniaError('The file was edited outside Ridnia after the last change. Undoing would lose that edit, so nothing was done.');
    }
    return this.goTo(last, true);
  }

  /** Bring back what the last undo took back, as long as nothing was changed since. */
  redo(): Reverted {
    const current = hash(this.bytes());
    const last = this.snapshots(true).findLast((s) => s.next === current);
    if (!last) throw new RidniaError('There is nothing to bring back: nothing was undone, or the tree was changed since. On the command line, "ridnia history" lists every state that is kept.');
    if (this.mcp && !last.mcp) throw new RidniaError('This was undone on the command line. Only the user can bring it back, with "ridnia redo".');
    return this.goTo(last, false);
  }

  /** Every state that is kept, oldest first: what changes replaced, and what was undone. */
  history(): { number: number; replaced: Date; people: number }[] {
    return [...this.snapshots(false), ...this.snapshots(true)].sort((a, b) => a.number - b.number).map(({ name, number }) => {
      const path = join(this.historyDir, name);
      return { number, replaced: statSync(path).mtime, people: this.parse(readFileSync(path)).size };
    });
  }

  /** Go to any state of the history. This is a change like any other, so it can be undone. */
  restore(number: number): Reverted {
    const snapshot = [...this.snapshots(false), ...this.snapshots(true)].find((s) => s.number === number);
    if (!snapshot) throw new RidniaError(`There is no state number ${number} in the history.`);
    return this.replaceWith(readFileSync(join(this.historyDir, snapshot.name)), this.mcp, false);
  }

  private goTo(snapshot: Snapshot, undone: boolean): Reverted {
    const path = join(this.historyDir, snapshot.name);
    const reverted = this.replaceWith(readFileSync(path), snapshot.mcp, undone);
    rmSync(path, { force: true }); // The file holds it now.
    return reverted;
  }

  /** Put another state in the place of the current one, which is kept. */
  private replaceWith(other: Uint8Array, mcp: boolean, undone: boolean): Reverted {
    const current = this.bytes();
    const [now, then] = [this.parse(current), this.parse(other)];
    this.keep(current, { next: hash(other), mcp, undone });
    if (other.length === 0) rmSync(this.file, { force: true });
    else this.write(other);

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

  /** What changes replaced, or what was undone, oldest first. */
  private snapshots(undone: boolean): Snapshot[] {
    if (!existsSync(this.historyDir)) return [];
    return readdirSync(this.historyDir)
      .flatMap((name) => {
        const m = SNAPSHOT.exec(name);
        return m && (m[1] !== undefined) === undone ? [{ name, number: Number(m[2]), next: m[3]!, mcp: m[4] !== undefined }] : [];
      })
      .sort((a, b) => a.number - b.number);
  }

  /** Keep a state that is about to be replaced. */
  private keep(state: Uint8Array, { next, mcp, undone }: { next: string; mcp: boolean; undone: boolean }): void {
    mkdirSync(this.historyDir, { recursive: true });
    const number = String(Math.max(0, ...[false, true].map((kind) => this.snapshots(kind).at(-1)?.number ?? 0)) + 1).padStart(6, '0');
    writeFileSync(join(this.historyDir, `${undone ? 'undone-' : ''}${number}-${next}${mcp ? '-mcp' : ''}.ged`), state, { mode: 0o600 });

    // Besides the latest ones, the first of each day stays for good: many small changes must not push out what was there before.
    const days = new Set<string>();
    const all = this.snapshots(undone);
    all.forEach(({ name }, i) => {
      const path = join(this.historyDir, name);
      const day = statSync(path).mtime.toISOString().slice(0, 10);
      if (i < all.length - KEEP && days.has(day)) rmSync(path);
      days.add(day);
    });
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
