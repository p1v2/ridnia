import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultKeyFile } from './key.ts';

/** An app the owner has let in. The file holds no secrets: tokens are signed with a key derived from the secret key. */
export interface App {
  id: string;
  /** Where the app lives, such as "chatgpt.com". */
  name: string;
  client: string;
  since: string;
  used: string;
  /** Counts the refresh tokens handed out; only the latest one is good. */
  turn: number;
  turnedAt: number;
}

export const defaultAppsFile = () => join(dirname(defaultKeyFile()), '.ridnia-apps.json');

/** The apps that were let in. The file is read every time, so what "ridnia apps --remove" does counts at once. */
export class Apps {
  private readonly file: string;

  constructor(file = defaultAppsFile()) {
    this.file = file;
  }

  list(): App[] {
    return existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as { apps: App[] }).apps : [];
  }

  get(id: string): App | undefined {
    return this.list().find((a) => a.id === id);
  }

  put(app: App): void {
    this.save([...this.list().filter((a) => a.id !== app.id), app]);
  }

  /** Take access back, by id or by name. Returns what was removed. */
  remove(which: string): App[] {
    const all = this.list();
    const gone = all.filter((a) => a.id === which || a.name === which);
    if (gone.length > 0) this.save(all.filter((a) => !gone.includes(a)));
    return gone;
  }

  private save(apps: App[]): void {
    const temporary = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ apps }, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, this.file);
  }
}
