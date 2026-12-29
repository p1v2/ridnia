import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Apps } from './apps.ts';
import { consentPage, errorPage } from './consent.ts';
import { sameSecret } from './key.ts';
import type { LivingRule } from './tree.ts';

/*
 * A small OAuth 2.1 authorization server for one person, for apps that cannot be given a key: the owner types the secret key into a
 * page of this server, and the app gets tokens of its own. It follows the authorization part of MCP 2026-07-28 and keeps next to
 * nothing: an app's id says which addresses it may return to, and tokens are signed with a secret that comes from the key.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_LIVES = 2 * MINUTE;
const TOKEN_LIVES = 60 * MINUTE;
/** An app that has not been used for this long has to ask again. */
const APP_LIVES = 90 * DAY;
/** A refresh token may be used once more within this time, for when the answer got lost on the way. */
const RETRY = MINUTE;

export interface Reply {
  status: number;
  headers: Record<string, string>;
  body: string;
}

interface Code {
  client: string;
  redirect: string;
  challenge: string;
  expires: number;
  /** Set once the code has been used. */
  app?: string;
}

export interface OAuthOptions {
  key: () => string;
  apps: Apps;
  living: LivingRule;
  log: (line: string) => void;
  /** Fetches the document of an app that introduces itself by a web address. */
  fetch?: typeof fetch;
  now?: () => number;
}

const NO_STORE = { 'cache-control': 'no-store' };
const json = (status: number, value: unknown): Reply => ({ status, headers: { ...NO_STORE, 'content-type': 'application/json' }, body: JSON.stringify(value) });
const problem = (error: string, description: string, status = 400) => json(status, { error, error_description: description });
const hash = (text: string) => createHash('sha256').update(text).digest();

const isLoopback = (url: URL) => url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

/** An address an app may be sent back to: https, this device, or an app's own scheme such as cursor://. */
function readRedirect(text: unknown): URL | undefined {
  if (typeof text !== 'string' || text.length > 2000 || !URL.canParse(text)) return undefined;
  const url = new URL(text);
  if (url.hash || url.username || url.password) return undefined;
  if (url.protocol === 'https:' || isLoopback(url)) return url;
  const isOwnScheme = text.toLowerCase().startsWith(`${url.protocol}//`) && !['http:', 'javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'ftp:', 'ws:', 'wss:'].includes(url.protocol);
  return isOwnScheme ? url : undefined;
}

/** Programs on this device listen on whatever port is free, so the port does not count there. */
function comparable(url: URL): string {
  if (!isLoopback(url)) return url.href;
  const copy = new URL(url);
  copy.port = '';
  return copy.href;
}

const mark = (url: URL) => hash(comparable(url)).subarray(0, 16).toString('base64url');

export class OAuth {
  private readonly codes = new Map<string, Code>();
  private readonly key: () => string;
  private readonly apps: Apps;
  private readonly living: LivingRule;
  private readonly log: (line: string) => void;
  private readonly fetch: typeof fetch;
  private readonly now: () => number;

  constructor(options: OAuthOptions) {
    this.key = options.key;
    this.apps = options.apps;
    this.living = options.living;
    this.log = options.log;
    this.fetch = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  // ---- what clients read first ----

  resourceMetadata(origin: string): Reply {
    return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ['header'], resource_name: 'Ridnia family tree' });
  }

  serverMetadata(origin: string): Reply {
    return json(200, {
      issuer: origin,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/token`,
      registration_endpoint: `${origin}/register`,
      client_id_metadata_document_supported: true,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    });
  }

  /** Dynamic registration. Nothing is stored: the id itself says where the app may be sent back to, so anyone may ask for one. */
  register(body: string): Reply {
    let request: { redirect_uris?: unknown; client_name?: unknown };
    try {
      request = JSON.parse(body) as typeof request;
    } catch {
      return problem('invalid_client_metadata', 'The body must be JSON.');
    }
    const uris: unknown[] = Array.isArray(request?.redirect_uris) ? request.redirect_uris : [];
    const urls = uris.map(readRedirect);
    if (urls.length === 0 || urls.length > 10 || urls.includes(undefined)) {
      return problem('invalid_redirect_uri', 'Give one to ten redirect_uris: https, http on localhost, or the scheme of an app.');
    }
    return json(201, {
      client_id: ['ridnia', ...new Set((urls as URL[]).map(mark))].join('.'),
      client_id_issued_at: Math.floor(this.now() / 1000),
      ...(typeof request.client_name === 'string' ? { client_name: request.client_name.slice(0, 200) } : {}),
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  }

  // ---- asking the owner ----

  /** Show the page that asks for the key. */
  authorize(query: URLSearchParams, origin: string): Reply {
    const checked = this.check(query, origin);
    return 'reply' in checked ? checked.reply : consentPage({ query, redirect: checked.redirect, isDevice: isLoopback(checked.redirect), living: this.living });
  }

  /** Take the answer from that page. */
  async decide(form: URLSearchParams, origin: string): Promise<Reply> {
    const checked = this.check(form, origin);
    if ('reply' in checked) return checked.reply;
    const { redirect, client } = checked;
    if (form.get('answer') !== 'allow') return this.sendBack(form, origin, { error: 'access_denied' });
    if (!sameSecret(form.get('key')?.trim() ?? '', this.key())) {
      this.log(`a wrong key was given for ${nameOf(redirect)}`);
      return consentPage({ query: form, redirect, isDevice: isLoopback(redirect), living: this.living, isWrong: true });
    }
    // Only now, with the owner's word, is the address of an app looked up: strangers cannot make this server fetch anything.
    if (client.startsWith('https:') && !(await this.isListed(client, redirect))) {
      return errorPage('This app could not be checked', `${client} does not say that the app may return to ${redirect.host}. Nothing was allowed.`);
    }
    for (const [code, { expires }] of this.codes) if (expires < this.now()) this.codes.delete(code);
    const code = randomBytes(32).toString('base64url');
    this.codes.set(code, { client, redirect: form.get('redirect_uri')!, challenge: form.get('code_challenge')!, expires: this.now() + CODE_LIVES });
    this.log(`allowed ${nameOf(redirect)}`);
    return this.sendBack(form, origin, { code });
  }

  private check(query: URLSearchParams, origin: string): { redirect: URL; client: string } | { reply: Reply } {
    const redirect = readRedirect(query.get('redirect_uri'));
    const client = query.get('client_id') ?? '';
    // With a wrong address or app nobody is sent anywhere: this may be a trap for the owner.
    if (!redirect) return { reply: errorPage('This link is broken', 'It does not say where to return to. Start again from the app.') };
    const isKnown = client.startsWith('ridnia.') ? client.split('.').includes(mark(redirect)) : isDocumentAddress(client);
    if (!isKnown) return { reply: errorPage('This app is not known', 'Remove the connection in the app and add it again.') };

    const refuse = (error: string, description: string) => ({ reply: this.sendBack(query, origin, { error, error_description: description }) });
    if (query.get('response_type') !== 'code') return refuse('unsupported_response_type', 'Only code is supported.');
    if (query.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(query.get('code_challenge') ?? '')) return refuse('invalid_request', 'PKCE with S256 is required.');
    if (!isThisServer(query, origin)) return refuse('invalid_target', `Tokens are for ${origin}/mcp only.`);
    return { redirect, client };
  }

  private sendBack(query: URLSearchParams, origin: string, answer: Record<string, string>): Reply {
    const url = new URL(query.get('redirect_uri')!);
    const state = query.get('state');
    for (const [name, value] of Object.entries({ ...answer, ...(state === null ? {} : { state }), iss: origin })) url.searchParams.set(name, value);
    return { status: 303, headers: { ...NO_STORE, location: url.href, 'referrer-policy': 'no-referrer' }, body: '' };
  }

  /** Whether the document at the app's address names the address to return to. */
  private async isListed(client: string, redirect: URL): Promise<boolean> {
    try {
      const response = await this.fetch(client, { redirect: 'error', signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
      const text = response.ok ? await response.text() : '';
      if (text.length > 64 * 1024) return false;
      const document = JSON.parse(text) as { client_id?: unknown; redirect_uris?: unknown };
      const uris: unknown[] = Array.isArray(document.redirect_uris) ? document.redirect_uris : [];
      return document.client_id === client && uris.map(readRedirect).some((u) => u !== undefined && comparable(u) === comparable(redirect));
    } catch (e) {
      this.log(`could not look up ${client}: ${(e as Error).message}`);
      return false;
    }
  }

  // ---- tokens ----

  token(form: URLSearchParams, origin: string): Reply {
    if (!isThisServer(form, origin)) return problem('invalid_target', `Tokens are for ${origin}/mcp only.`);
    if (form.get('grant_type') === 'authorization_code') return this.redeemCode(form);
    if (form.get('grant_type') === 'refresh_token') return this.refresh(form);
    return problem('unsupported_grant_type', 'Use authorization_code or refresh_token.');
  }

  /** Whether an access token is good. */
  accepts(token: string): boolean {
    const claims = this.open(token, 'access');
    const app = claims && Number(claims.x) > this.now() ? this.apps.get(String(claims.a)) : undefined;
    if (!app) return false;
    const today = this.today();
    if (app.used !== today) this.apps.put({ ...app, used: today });
    return true;
  }

  private redeemCode(form: URLSearchParams): Reply {
    const text = form.get('code') ?? '';
    const code = this.codes.get(text);
    const bad = problem('invalid_grant', 'The code is wrong, used or too old.');
    if (!code || code.expires < this.now()) return bad;
    if (code.app !== undefined) {
      // Somebody else has the code as well, and there is no telling who came first.
      this.apps.remove(code.app);
      this.log('a code was used twice, so the access it gave was taken back');
      return bad;
    }
    const proof = hash(form.get('code_verifier') ?? '').toString('base64url');
    if (form.get('client_id') !== code.client || form.get('redirect_uri') !== code.redirect || !sameSecret(proof, code.challenge)) return bad;
    const app = { id: randomBytes(9).toString('base64url'), name: nameOf(new URL(code.redirect)), client: code.client, since: this.today(), used: this.today(), turn: 1, turnedAt: this.now() };
    code.app = app.id;
    this.apps.put(app);
    return this.issue(app.id, app.turn);
  }

  private refresh(form: URLSearchParams): Reply {
    const claims = this.open(form.get('refresh_token') ?? '', 'refresh');
    const app = claims && this.apps.get(String(claims.a));
    const bad = problem('invalid_grant', 'The refresh token is not good any more. Connect the app again.');
    if (!app || (form.get('client_id') ?? app.client) !== app.client) return bad;
    if (this.now() - Date.parse(app.used) > APP_LIVES) {
      this.apps.remove(app.id);
      return bad;
    }
    if (claims.n === app.turn - 1 && this.now() - app.turnedAt < RETRY) return this.issue(app.id, app.turn);
    if (claims.n !== app.turn) {
      // An old token turns up again: it was stolen, or the one after it was.
      this.apps.remove(app.id);
      this.log(`an old token of ${app.name} was used, so its access was taken back`);
      return bad;
    }
    this.apps.put({ ...app, used: this.today(), turn: app.turn + 1, turnedAt: this.now() });
    return this.issue(app.id, app.turn + 1);
  }

  private issue(app: string, turn: number): Reply {
    return json(200, {
      access_token: this.seal('access', { a: app, x: this.now() + TOKEN_LIVES }),
      token_type: 'Bearer',
      expires_in: TOKEN_LIVES / 1000,
      refresh_token: this.seal('refresh', { a: app, n: turn }),
    });
  }

  /** Sign with a secret made from the key, so that a new key ends every token. The kind goes in, so one cannot pass for another. */
  private seal(kind: string, claims: Record<string, unknown>): string {
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${body}.${createHmac('sha256', this.key()).update(`ridnia ${kind} token\n${body}`).digest('base64url')}`;
  }

  private open(token: string, kind: string): Record<string, unknown> | undefined {
    const body = token.split('.')[0]!;
    const claims = () => JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
    const signed = `${body}.${createHmac('sha256', this.key()).update(`ridnia ${kind} token\n${body}`).digest('base64url')}`;
    return sameSecret(token, signed) ? claims() : undefined;
  }

  private today(): string {
    return new Date(this.now()).toISOString().slice(0, 10);
  }
}

/** An app is known by where it takes the owner afterwards. That cannot be faked, unlike the name it gives itself. */
export const nameOf = (redirect: URL) => (redirect.protocol === 'https:' ? redirect.host : isLoopback(redirect) ? 'an app on your device' : `${redirect.protocol}//${redirect.host}`);

/** An app may use the address of a document about itself as its id. */
function isDocumentAddress(client: string): boolean {
  if (client.length > 2000 || !URL.canParse(client)) return false;
  const url = new URL(client);
  const isPublicName = url.hostname.includes('.') && !/^[\d.]+$/.test(url.hostname) && !url.hostname.startsWith('[');
  return url.protocol === 'https:' && url.href === client && url.pathname !== '/' && url.port === '' && isPublicName && !url.hash && !url.username && !url.password;
}

const isThisServer = (query: URLSearchParams, origin: string) => query.getAll('resource').every((r) => r.replace(/\/$/, '').toLowerCase() === `${origin}/mcp`.toLowerCase() || r.replace(/\/$/, '').toLowerCase() === origin.toLowerCase());
