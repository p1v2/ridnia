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
  assert.equal((await client.listTools()).tools.length, 10);
  assert.match(client.getInstructions() ?? '', /family tree/);

  assert.match((await call('add_person', { name: 'Микола', relation: 'grandfather' })).text, /empty.*relation "self"/);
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

  await call('undo');
  assert.equal(JSON.parse((await call('find_people')).text).total, 4);
});
