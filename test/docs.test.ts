import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
// @ts-expect-error a script without types
import { reference } from '../scripts/docs.mjs';
import { VERSION } from '../dist/version.js';

const read = (file: string) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);

test('the reference says what the program says', async () => {
  const now = (await reference()) as string;
  assert.equal(read('docs/reference.md'), now, 'run "npm run docs"');
  const tools = names(now, /^### `(\w+)`$/gm);
  assert.deepEqual(names(read('README.md'), /^\| `(\w+_?\w*)` \| /gm), tools, 'the table in README.md');
  assert.deepEqual((JSON.parse(read('mcpb/manifest.json')) as { tools: { name: string }[] }).tools.map((t) => t.name), tools, 'mcpb/manifest.json');
  assert.ok(read('llms.txt').includes(`all ${tools.length} MCP tools`));
});

test('this version is in the list of changes', () => {
  assert.match(read('CHANGELOG.md'), new RegExp(`^## ${VERSION.replaceAll('.', '\\.')}$`, 'm'));
});

test('files of this repository that the docs link to exist', () => {
  for (const file of ['README.md', 'llms.txt', 'AGENTS.md', 'CHANGELOG.md']) {
    const text = read(file);
    const linked = [...names(text, /p1v2\/ridnia\/(?:blob\/)?main\/([^)#\s]+)/g), ...names(text, /\]\((?!https?:|#)([^)#]+)/g)];
    assert.ok(linked.length > 0);
    for (const path of linked) assert.ok(existsSync(path), `${file} links to ${path}`);
  }
});

test('the example for the library in the README works', async () => {
  const example = /## Library\n\n```ts\n(.*?)```/s.exec(read('README.md'))![1]!;
  const dir = mkdtempSync(join(tmpdir(), 'ridnia-'));
  const script = example
    .replace(`'@p1v2/ridnia'`, `'${pathToFileURL('dist/index.js').href}'`)
    .replace(`'family.ged'`, JSON.stringify(join(dir, 'family.ged')))
    .replace('console.log(', 'export const drawn = (')
    .replace(`tree.find('mykola')`, `export const found = tree.find('mykola')`)
    .replace('tree.relationship(', 'export const kin = tree.relationship(');
  writeFileSync(join(dir, 'example.mjs'), script);
  const { drawn, found, kin } = (await import(pathToFileURL(join(dir, 'example.mjs')).href)) as { drawn: string; found: { id: string; name: string; born: string }[]; kin: string };
  assert.match(drawn, /father: Mykola Koval \(1932 –\) \[I3\]/);
  assert.deepEqual([found.length, found[0]!.id, found[0]!.name, found[0]!.born, kin], [1, 'I3', 'Mykola Koval', '1932', 'grandfather']);
});
