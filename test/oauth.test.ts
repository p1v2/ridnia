import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/client';
import { Apps, Family, serveHttp } from '../dist/index.js';
import { OAuth } from '../dist/oauth.js';

const CALLBACK = 'https://chatgpt.com/connector/callback';
const APP_DOCUMENT = 'https://app.example.com/oauth/client.json';
let key: string;
let dir: string;
let apps: Apps;
let server: Server;
let base: string;
let log: string[];
let lookups: string[];

beforeEach(async () => {
  key = randomBytes(32).toString('base64url');
  dir = mkdtempSync(join(tmpdir(), 'ridnia-'));
  apps = new Apps(join(dir, 'apps.json'));
  [log, lookups] = [[], []];
  const file = join(dir, 'family.ged');
  new Family(file).change((t) => t.add({ name: 'Тарас Коваль', relation: 'self' }));
  const fetchDocument = (async (address: string) => {
    lookups.push(address);
    return Response.json({ client_id: APP_DOCUMENT, client_name: 'Example', redirect_uris: ['https://app.example.com/callback', 'http://localhost/callback'] });
  }) as unknown as typeof fetch;
  server = await serveHttp({ file, port: 0, key: () => key, apps, log: (l) => log.push(l), fetch: fetchDocument });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => server.close().closeAllConnections());

const verifier = 'v'.repeat(50);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const post = (path: string, form: Record<string, string>) => fetch(base + path, { method: 'POST', body: new URLSearchParams(form), redirect: 'manual' });
const register = async (redirect_uris: unknown[]) => fetch(`${base}/register`, { method: 'POST', body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris }), headers: { 'content-type': 'application/json' } });
const clientFor = async (redirect: string) => ((await (await register([redirect])).json()) as { client_id: string }).client_id;
const ask = async (more: Record<string, string> = {}) => ({
  client_id: await clientFor(more.redirect_uri ?? CALLBACK), redirect_uri: CALLBACK, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's&"1', resource: `${base}/mcp`, ...more,
});
const allow = async (request: Record<string, string>) => {
  const r = await post('/authorize', { ...request, key, answer: 'allow' });
  assert.equal(r.status, 303, await r.text());
  return new URL(r.headers.get('location')!).searchParams;
};
const redeem = (request: Record<string, string>, code: string, more: Record<string, string> = {}) =>
  post('/token', { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: request.client_id!, redirect_uri: request.redirect_uri!, resource: `${base}/mcp`, ...more });
type Tokens = { access_token: string; refresh_token: string; expires_in: number };
const signIn = async (request?: Record<string, string>) => {
  const r = request ?? (await ask());
  return { request: r, tokens: (await (await redeem(r, (await allow(r)).get('code')!)).json()) as Tokens };
};
const refresh = (request: Record<string, string>, refresh_token: string) => post('/token', { grant_type: 'refresh_token', refresh_token, client_id: request.client_id! });
const status = async (token: string) =>
  (await fetch(`${base}/mcp`, { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` } })).status;

/** The sign-in of the official MCP client, with a person who opens the page and types the key. */
function person(callback: string, clientMetadataUrl?: string): OAuthClientProvider & { answer?: URLSearchParams } {
  const saved: Record<string, unknown> = {};
  return {
    redirectUrl: callback,
    ...(clientMetadataUrl ? { clientMetadataUrl } : {}),
    clientMetadata: { client_name: 'Test', redirect_uris: [callback], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
    state: () => 'xyz',
    clientInformation: () => saved.client as never,
    saveClientInformation: (c) => void (saved.client = c),
    tokens: () => saved.tokens as never,
    saveTokens: (t) => void (saved.tokens = t),
    saveCodeVerifier: (v) => void (saved.verifier = v),
    codeVerifier: () => saved.verifier as string,
    async redirectToAuthorization(url) {
      const page = await (await fetch(url)).text();
      const form = Object.fromEntries([...page.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!.replaceAll(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))]));
      this.answer = await allow(form);
    },
  };
}

for (const [how, document] of [['registers', undefined], ['has a document about itself', APP_DOCUMENT]] as const) {
  test(`the official client signs in when it ${how}`, async () => {
    const owner = person(document ? 'https://app.example.com/callback' : CALLBACK, document);
    const connect = () => {
      const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: owner });
      const client = new Client({ name: 'test', version: '0' });
      return { transport, client, done: client.connect(transport) };
    };
    const first = connect();
    await assert.rejects(first.done, UnauthorizedError);
    await first.transport.finishAuth(owner.answer!);
    const { client, done } = connect();
    await done;
    assert.equal((await client.listTools()).tools.length, 13);
    await client.close();
    assert.deepEqual(apps.list().map((a) => a.name), [document ? 'app.example.com' : 'chatgpt.com']);
    assert.equal(lookups.length, document ? 1 : 0);
  });
}

test('a request without a key says where to sign in, for the address that was used', async () => {
  const r = await fetch(`${base}/mcp`, { method: 'POST' });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate')!, new RegExp(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`));
  const { authorization_servers, resource } = (await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json()) as { authorization_servers: string[]; resource: string };
  assert.deepEqual([authorization_servers, resource], [[base], `${base}/mcp`]);
  assert.equal(log.length, 0, 'which is how every app starts, so it is not logged');
});

test('the page names the address that gets access, not the name the app gives itself, and nothing can be injected', async () => {
  const request = await ask({ state: '"><script>alert(1)</script>' });
  const r = await fetch(`${base}/authorize?${new URLSearchParams(request)}`);
  const page = await r.text();
  assert.match(page, /<h1>Let chatgpt\.com use your family tree\?<\/h1>/);
  assert.doesNotMatch(page, /<script|ChatGPT/);
  assert.match(r.headers.get('content-security-policy')!, /default-src 'none'.*form-action 'self' https:\/\/chatgpt\.com; frame-ancestors 'none'/);
  const trick = 'https://chatgpt.com.evil.example/cb';
  assert.match(await (await fetch(`${base}/authorize?${new URLSearchParams(await ask({ redirect_uri: trick }))}`)).text(), /Let chatgpt\.com\.evil\.example use/);
});

test('without the key nothing is allowed, and saying no is told to the app', async () => {
  const request = await ask();
  for (const wrong of ['', 'nope', key.slice(1)]) {
    const r = await post('/authorize', { ...request, key: wrong, answer: 'allow' });
    assert.equal(r.status, 403);
    assert.match(await r.text(), /This is not the key/);
  }
  const no = new URL((await post('/authorize', { ...request, key, answer: 'deny' })).headers.get('location')!);
  assert.deepEqual([no.searchParams.get('error'), no.searchParams.get('state'), no.searchParams.get('iss')], ['access_denied', 's&"1', base]);
  assert.deepEqual(apps.list(), []);
  assert.ok(!log.join().includes(key));
});

test('nobody is sent to an address the app did not name', async () => {
  const request = await ask();
  const bad = [{ redirect_uri: 'https://evil.example/' }, { redirect_uri: `${CALLBACK}/more` }, { redirect_uri: 'javascript:alert(1)' }, { redirect_uri: '' }, { client_id: 'ridnia' }, { client_id: 'other' }, { client_id: 'http://app.example.com/x' }, { client_id: 'https://127.0.0.1/x' }, { client_id: 'https://localhost/x' }, { client_id: 'https://app.example.com:8443/x' }];
  for (const change of bad) {
    const r = await post('/authorize', { ...request, ...change, key, answer: 'allow' });
    assert.deepEqual([r.status, r.headers.get('location')], [400, null], JSON.stringify(change));
  }
  assert.deepEqual(lookups, []);
});

test('an app address is looked up only after the key, and must name where to return to', async () => {
  const request = await ask({ client_id: APP_DOCUMENT, redirect_uri: 'https://evil.example/cb' });
  await fetch(`${base}/authorize?${new URLSearchParams(request)}`);
  await post('/authorize', { ...request, key: 'wrong', answer: 'allow' });
  assert.deepEqual(lookups, []);
  const r = await post('/authorize', { ...request, key, answer: 'allow' });
  assert.deepEqual([r.status, r.headers.get('location'), lookups], [400, null, [APP_DOCUMENT]]);
});

test('registration takes https, this device and app schemes, and nothing else', async () => {
  for (const good of ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3118/callback', 'http://127.0.0.1/callback', 'cursor://anysphere.cursor-mcp/oauth/callback']) assert.equal((await register([good])).status, 201, good);
  for (const bad of ['http://example.com/', 'javascript:alert(1)', 'javascript://x/%0aalert(1)', 'data:text/html,x', 'https://user:pw@example.com/', 'https://example.com/#x', 'relative', 5]) assert.equal((await register([bad])).status, 400, String(bad));
  assert.equal((await register([])).status, 400);
  assert.equal((await fetch(`${base}/register`, { method: 'POST', body: 'x'.repeat(100_000) })).status, 413);
});

test('on this device the port may change', async () => {
  const client_id = await clientFor('http://localhost:3118/callback');
  const r = await fetch(`${base}/authorize?${new URLSearchParams(await ask({ client_id, redirect_uri: 'http://localhost:49152/callback' }))}`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Any program on this device could ask/);
});

test('PKCE is required, and tokens for another server are not given', async () => {
  for (const [change, error] of [[{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge: '' }, 'invalid_request'], [{ response_type: 'token' }, 'unsupported_response_type'], [{ resource: 'https://other.example/mcp' }, 'invalid_target']] as const) {
    const r = await fetch(`${base}/authorize?${new URLSearchParams(await ask(change))}`, { redirect: 'manual' });
    assert.equal(new URL(r.headers.get('location')!).searchParams.get('error'), error);
  }
});

test('a code works once, for the same app, address and verifier', async () => {
  const request = await ask();
  for (const change of [{ code_verifier: 'w'.repeat(50) }, { client_id: 'other' }, { redirect_uri: 'https://evil.example/' }, { code: 'guess' }] as Record<string, string>[]) {
    assert.equal((await redeem(request, (await allow(request)).get('code')!, change)).status, 400, JSON.stringify(change));
  }
  const code = (await allow(request)).get('code')!;
  const { access_token } = (await (await redeem(request, code)).json()) as Tokens;
  assert.equal(await status(access_token), 200);
  assert.equal((await redeem(request, code)).status, 400);
  assert.equal(await status(access_token), 401, 'a code used twice was stolen, so what it gave is taken back');
});

test('refresh tokens change every time, and an old one ends the access', async () => {
  const { request, tokens } = await signIn();
  const second = (await (await refresh(request, tokens.refresh_token)).json()) as Tokens;
  assert.equal(await status(second.access_token), 200);
  assert.equal((await refresh(request, tokens.refresh_token)).status, 200, 'once more at once, in case the answer got lost');
  const third = (await (await refresh(request, second.refresh_token)).json()) as Tokens;
  const r = await refresh(request, tokens.refresh_token);
  assert.deepEqual([r.status, ((await r.json()) as { error: string }).error], [400, 'invalid_grant']);
  assert.equal(await status(third.access_token), 401);
  assert.deepEqual(apps.list(), []);
});

test('one kind of token does not pass for another, nor a changed one', async () => {
  const { request, tokens } = await signIn();
  assert.equal(await status(tokens.refresh_token), 401);
  assert.equal((await refresh(request, tokens.access_token)).status, 400);
  const [body, signature] = tokens.access_token.split('.') as [string, string];
  const later = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), x: Date.now() * 2 })).toString('base64url');
  for (const forged of [`${later}.${signature}`, `${body}.`, body, `${body}.${signature}x`]) assert.equal(await status(forged), 401);
  assert.equal((await refresh({ client_id: 'other' }, tokens.refresh_token)).status, 400);
});

test('taking back one app, or changing the key, counts at once', async () => {
  const [one, two] = [await signIn(), await signIn(await ask({ redirect_uri: 'https://claude.ai/api/mcp/auth_callback' }))];
  assert.equal(new Apps(join(dir, 'apps.json')).remove('chatgpt.com').length, 1);
  assert.deepEqual([await status(one.tokens.access_token), await status(two.tokens.access_token)], [401, 200]);
  key = randomBytes(32).toString('base64url');
  assert.equal(await status(two.tokens.access_token), 401);
  assert.equal((await refresh(two.request, two.tokens.refresh_token)).status, 400);
});

test('the list of apps holds no secrets', { skip: process.platform === 'win32' }, async () => {
  const { tokens } = await signIn();
  const file = join(dir, 'apps.json');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  for (const secret of [key, tokens.access_token, tokens.refresh_token]) assert.ok(!readFileSync(file, 'utf8').includes(secret));
});

test('codes, tokens and forgotten apps run out', async () => {
  let now = Date.now();
  const oauth = new OAuth({ key: () => key, apps, living: 'names', log: () => {}, now: () => now });
  const origin = 'https://tree.example.com';
  const client_id = (JSON.parse(oauth.register(JSON.stringify({ redirect_uris: [CALLBACK] })).body) as { client_id: string }).client_id;
  const request = { client_id, redirect_uri: CALLBACK, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', key, answer: 'allow' };
  const code = async () => new URL((await oauth.decide(new URLSearchParams(request), origin)).headers.location!).searchParams.get('code')!;
  const redeemed = (c: string) => oauth.token(new URLSearchParams({ grant_type: 'authorization_code', code: c, code_verifier: verifier, client_id, redirect_uri: CALLBACK }), origin);
  const late = await code();
  now += 3 * 60_000;
  assert.equal(redeemed(late).status, 400);
  const tokens = JSON.parse(redeemed(await code()).body) as Tokens;
  assert.ok(oauth.accepts(tokens.access_token));
  now += 61 * 60_000;
  assert.ok(!oauth.accepts(tokens.access_token));
  now += 100 * 24 * 60 * 60_000;
  assert.equal(oauth.token(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id }), origin).status, 400);
});

test('behind a tunnel the outside address is used', async () => {
  const { request } = await import('node:http');
  const issuer = (headers: Record<string, string>) => new Promise<string>((resolve, reject) => {
    request(`${base}/.well-known/oauth-authorization-server`, { headers }, async (r) => {
      let text = '';
      for await (const part of r) text += part;
      resolve((JSON.parse(text) as { issuer: string }).issuer);
    }).on('error', reject).end();
  });
  assert.equal(await issuer({ host: 'pi.example.ts.net' }), 'https://pi.example.ts.net');
  assert.equal(await issuer({ host: 'pi.example.ts.net:443', 'x-forwarded-proto': 'https' }), 'https://pi.example.ts.net');
  assert.equal(await issuer({ host: 'evil"><b>' }), 'https://unknown.invalid');
});
