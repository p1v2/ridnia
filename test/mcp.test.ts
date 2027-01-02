import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const client = new Client({ name: 'test', version: '0' });
before(() => client.connect(new StdioClientTransport({
  command: process.execPath,
  args: ['dist/cli.js', 'mcp', '--file', join(mkdtempSync(join(tmpdir(), 'ridnia-')), 'family.ged')],
})));
after(() => client.close());

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const [first] = r.content as { type: string; text: string }[];
  return { error: r.isError === true, text: first!.text };
};

test('a whole conversation over MCP', async () => {
  assert.equal((await client.listTools()).tools.length, 14);
  assert.match(client.getInstructions() ?? '', /family tree/);

  assert.match((await call('add_person', { name: 'Микола', relation: 'grandfather' })).text, /empty.*relation "self".*\n.*no file at .*family\.ged yet/);
  await call('add_person', { name: 'Тарас Коваль', relation: 'self', sex: 'm' });

  const unclear = await call('add_person', { name: 'Микола Коваль', relation: 'grandfather' });
  assert.ok(unclear.error);
  assert.match(unclear.text, /relation="father\.father"/);

  const added = await call('add_person', { name: 'Микола Коваль', relation: 'paternal grandfather', born: '1932' });
  assert.ok(!added.error);
  assert.deepEqual(JSON.parse(added.text).alsoAdded, ['(unnamed father of Тарас Коваль) [I2]']);
  assert.equal(JSON.parse(added.text).person.relationToMe, 'grandfather');

  // Parallel calls, as models like to make, must not overwrite each other.
  await Promise.all([
    call('add_person', { name: 'Петро Коваль', relation: 'father' }),
    call('add_person', { name: 'Олена Коваль', relation: 'mother' }),
    call('add_person', { name: 'Ганна Коваль', relation: 'paternal grandmother' }),
  ]);
  assert.equal(JSON.parse((await call('find_people')).text).total, 5);
  assert.match((await call('show_tree')).text, /father: Петро.*\n.*father: Микола/);

  const cited = await call('update_person', { person: 'Ганна', died: '1901', source: { title: 'Метрична книга', page: 'арк. 7' } });
  assert.match(cited.text, /death source: Метрична книга \[S1\]; арк\. 7/);
  assert.equal(JSON.parse((await call('find_sources')).text).sources[0].cited, 1);
  await call('undo');

  await call('undo');
  assert.equal(JSON.parse((await call('find_people')).text).total, 4);
});

test('one call cannot keep the server busy', async () => {
  for (const args of [{ name: 'X', relation: `${'great-'.repeat(30)}grandfather` }, { name: 'X', relation: 'father', note: 'x'.repeat(100_001) }, { name: 'X'.repeat(301) }]) {
    const r = await call('add_person', args).catch((e: Error) => ({ error: true, text: e.message }));
    assert.ok(r.error, r.text.slice(0, 200));
    assert.ok(r.text.length < 1000);
  }
  assert.ok(!(await call('find_people')).error, 'and it still answers');
});
