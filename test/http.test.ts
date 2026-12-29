import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Apps, createKey, Family, readKey, serveHttp } from '../dist/index.js';

delete process.env.RIDNIA_KEY;
const dir = mkdtempSync(join(tmpdir(), 'ridnia-'));
const [file, keyFile] = [join(dir, 'family.ged'), join(dir, 'key')];
const log: string[] = [];
let server: Server;
let url: string;

before(async () => {
  createKey(keyFile);
  new Family(file).change((t) => t.add({ name: 'Тарас Коваль', relation: 'self', born: '1990' }));
  server = await serveHttp({ file, port: 0, key: () => readKey(keyFile), apps: new Apps(join(dir, 'apps.json')), log: (line) => log.push(line) });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});
after(() => server.close().closeAllConnections());

const connect = async (key: string) => {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${key}` } } }));
  return client;
};
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;
const list = { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) };
const json = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

test('it listens on this computer only unless told otherwise', () => {
  assert.equal((server.address() as AddressInfo).address, '127.0.0.1');
});

test('the tree can be read and changed with the key, and living people stay private', async () => {
  const client = await connect(readKey(keyFile));
  await client.callTool({ name: 'add_person', arguments: { name: 'Микола /Коваль/', relation: 'paternal grandfather', born: '1890' } });
  const me = text(await client.callTool({ name: 'get_person', arguments: {} }));
  assert.match(me, /Тарас Коваль/);
  assert.doesNotMatch(me, /1990/);
  assert.match(text(await client.callTool({ name: 'show_tree', arguments: {} })), /Микола Коваль \(1890/);
  await client.close();
  assert.match(readFileSync(file, 'utf8'), /1 NAME Микола \/Коваль\//);
});

test('older clients, which open with initialize, work too', async () => {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } } });
  const r = await fetch(url, { method: 'POST', body, headers: { ...json, authorization: `Bearer ${readKey(keyFile)}` } });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /"serverInfo":\{"name":"ridnia"/);
});

test('without the right key nothing is told', async () => {
  const key = readKey(keyFile);
  const attempts: Record<string, string>[] = [{}, { authorization: 'Bearer wrong' }, { authorization: `Bearer ${key}x` }, { authorization: `Bearer ${key.slice(0, -1)}` }, { authorization: key }, { authorization: 'Bearer ' }, { 'x-api-key': key }];
  for (const headers of attempts) {
    const r = await fetch(url, { ...list, headers: { ...json, ...headers } });
    assert.equal(r.status, 401, JSON.stringify(Object.keys(headers)));
    assert.match(r.headers.get('www-authenticate')!, /^Bearer/);
    assert.doesNotMatch(await r.text(), /find_people|Коваль|family/);
  }
  assert.equal((await fetch(`${url}?key=${key}`, { ...list, headers: json })).status, 401, 'a key in the address does not count');
  await assert.rejects(connect('wrong'));
  assert.ok(log.length > 0 && !log.join().includes(key), 'and the key is not in the log');
});

test('other addresses do not exist, with or without the key', async () => {
  for (const path of ['/', '/mcp/', '/.well-known/openid-configuration', '/family.ged', '/token', '/register']) {
    assert.equal((await fetch(new URL(path, url), { headers: { authorization: `Bearer ${readKey(keyFile)}` } })).status, 404, path);
  }
});

test('a request that is too large is refused before it is sent', async () => {
  // Only the size is announced. Sending it all would race against the server, which answers and hangs up without reading on.
  const status = await new Promise((resolve, reject) => {
    const headers = { ...json, authorization: `Bearer ${readKey(keyFile)}`, 'content-length': 2 * 1024 * 1024 };
    const r = request(url, { method: 'POST', headers }, (response) => {
      resolve(response.statusCode);
      r.destroy();
    });
    r.on('error', reject);
    r.write('{');
  });
  assert.equal(status, 413);
});

test('a new key replaces the old one at once', async () => {
  const old = readKey(keyFile);
  const client = await connect(createKey(keyFile));
  assert.equal((await client.listTools()).tools.length, 13);
  await client.close();
  await assert.rejects(connect(old));
});

test('a key that others can read, or that is easy to guess, is refused', { skip: process.platform === 'win32' }, () => {
  assert.equal(statSync(keyFile).mode & 0o777, 0o600);
  chmodSync(keyFile, 0o644);
  assert.throws(() => readKey(keyFile), /Other users/);
  createKey(keyFile);
  assert.equal(statSync(keyFile).mode & 0o777, 0o600);
  process.env.RIDNIA_KEY = 'secret';
  try {
    assert.throws(() => readKey(keyFile), /too short/);
  } finally {
    delete process.env.RIDNIA_KEY;
  }
});
