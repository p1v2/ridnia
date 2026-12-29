import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { RidniaError } from './errors.ts';

const SHORTEST_KEY = 32;

export const defaultKeyFile = () => process.env.RIDNIA_KEY_FILE?.trim() || join(homedir(), '.ridnia-key');

/** Write a new random key, which only the owner of the file can read. An old one stops working at once. */
export function createKey(file = defaultKeyFile()): string {
  if (process.env.RIDNIA_KEY?.trim()) throw new RidniaError('The key is set in RIDNIA_KEY, so change it there.');
  const key = randomBytes(32).toString('base64url');
  rmSync(file, { force: true }); // Writing over an old file would keep its permissions.
  writeFileSync(file, `${key}\n`, { mode: 0o600, flag: 'wx' });
  return key;
}

/** The secret key: RIDNIA_KEY, or what the key file holds. */
export function readKey(file = defaultKeyFile()): string {
  const given = process.env.RIDNIA_KEY?.trim();
  if (!given && !existsSync(file)) throw new RidniaError(`There is no key yet. Make one with "ridnia key --new".`);
  if (!given && process.platform !== 'win32' && (statSync(file).mode & 0o077) !== 0) {
    throw new RidniaError(`Other users of this computer can read the key in ${file}. Make a new one with "ridnia key --new".`);
  }
  const key = given || readFileSync(file, 'utf8').trim();
  if (key.length < SHORTEST_KEY) throw new RidniaError(`The key is too short to be safe on a network; it needs at least ${SHORTEST_KEY} characters. "ridnia key --new" makes a good one.`);
  return key;
}

const digest = (text: string) => createHash('sha256').update(text).digest();

/** Compare secrets in a time that does not depend on them, so that timing tells nothing. */
export const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
