/**
 * A family tree in a GEDCOM file. `Family` is the file: it reads, changes, undoes. `Tree` is what is in it: people and how they are
 * related. People are added by what they are to somebody, such as "paternal grandfather" or "mother.brother.son".
 *
 * ```ts
 * const family = new Family('family.ged');
 * family.change((tree) => tree.add({ name: 'Taras Koval', relation: 'self' }));
 * family.change((tree) => tree.add({ name: 'Mykola Koval', relation: 'paternal grandfather', born: '1932' }));
 * ```
 *
 * @module
 */
export { AmbiguousError, RidniaError, type Choice } from './errors.ts';
export { Family, defaultFile, type Reverted } from './family.ts';
export { Tree, type AddInput, type Change, type Facts, type LivingRule, type Person, type Problem, type Relative, type Sex, type Topic } from './tree.ts';
export type { SourceInput, SourceRecord } from './sources.ts';
export { drawTree, personView, type Direction, type PersonView } from './render.ts';
export { createServer } from './mcp.ts';
export { serveHttp, type HttpOptions } from './http.ts';
export { createKey, readKey } from './key.ts';
export { Apps, type App } from './apps.ts';
