import { RidniaError } from './errors.ts';

/** A GEDCOM name: "Ludwig /van Beethoven/ Jr." is before, surname and after. */
export interface NameParts {
  before: string;
  surname: string;
  after: string;
}

const tidy = (s: string) => s.replaceAll(/\s+/g, ' ').trim();

export function readName(value: string): NameParts {
  const m = /^([^/]*)(?:\/([^/]*)\/?(.*))?$/s.exec(value)!;
  return { before: tidy(m?.[1] ?? value), surname: tidy(m?.[2] ?? ''), after: tidy((m?.[3] ?? '').replaceAll('/', ' ')) };
}

/** Read a name as typed. Slashes mark the surname, as in GEDCOM; without them it is the last of several words. */
export function parseTypedName(name: string): NameParts {
  const slashes = name.split('/').length - 1;
  if (slashes === 2) return readName(name);
  if (slashes !== 0) throw new RidniaError(`Mark the surname with two slashes, as in "Ludwig /van Beethoven/", not "${name}".`);
  const words = tidy(name).split(' ');
  const surname = words.length > 1 ? words.pop()! : '';
  return { before: words.join(' '), surname, after: '' };
}

export const showName = ({ before, surname, after }: NameParts) => tidy(`${before} ${surname} ${after}`);

export const writeName = ({ before, surname, after }: NameParts) => tidy(`${before} ${surname ? `/${surname}/` : ''} ${after}`);

/** Programs write a question mark or nothing at all for somebody whose name is not known. */
export const isNameless = (parts: NameParts) => /^[?.\s_-]*$/.test(showName(parts));
