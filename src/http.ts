import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { bearerAuthChallengeResponse, createMcpHandler, OAuthError, OAuthErrorCode, verifyBearerToken } from '@modelcontextprotocol/server';
import { Apps } from './apps.ts';
import { RidniaError } from './errors.ts';
import { readKey, sameSecret } from './key.ts';
import { createServer } from './mcp.ts';
import { OAuth, type Reply } from './oauth.ts';
import type { LivingRule } from './tree.ts';

export interface HttpOptions {
  file?: string;
  living?: LivingRule;
  /** Defaults to this computer only. Something that speaks HTTPS has to stand in front before the outside world can connect. */
  host?: string;
  port?: number;
  /** The address the outside world uses, such as "https://tree.example.com". Taken from each request when not given. */
  url?: string;
  /** Asked for on every request, so a new key counts at once. */
  key?: () => string;
  apps?: Apps;
  log?: (line: string) => void;
  /** Used to look up apps that introduce themselves by a web address. */
  fetch?: typeof fetch;
}

/**
 * Serve the tree over MCP on a network. Every request has to carry "Authorization: Bearer ...", with either the key itself or a
 * token that an app got through OAuth after the owner typed the key.
 */
export async function serveHttp(options: HttpOptions = {}): Promise<Server> {
  const { file, living = 'names', host = '127.0.0.1', port = 8765, key = readKey, apps = new Apps(), log = () => {}, fetch } = options;
  key(); // Fail now rather than on the first request.
  const fixedOrigin = options.url === undefined ? undefined : readOrigin(options.url);
  const oauth = new OAuth({ key, apps, living, log, ...(fetch ? { fetch } : {}) });
  const verifier = {
    async verifyAccessToken(token: string) {
      const isOwner = sameSecret(token, key());
      if (!isOwner && !oauth.accepts(token)) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Wrong key or token');
      return { token, clientId: isOwner ? 'owner' : 'app', scopes: [], expiresAt: Math.floor(Date.now() / 1000) + 60 };
    },
  };
  const mcp = createMcpHandler(() => createServer(file, living), { onerror: (e) => log(`error: ${e.message}`) });
  const answerMcp = toNodeHandler(mcp, { maxRequestBodySize: 1024 * 1024, onerror: (e) => log(`error: ${e.message}`) });

  // A browser never adds a key or token by itself, so a web page cannot reach the tree through its visitor, and Origin needs no check.
  const server = createHttpServer(async (req, res) => {
    const send = ({ status, headers, body }: Reply) => {
      // What a refused request still sends is not read, so its connection cannot be used again.
      res.writeHead(status, status >= 400 ? { ...headers, connection: 'close' } : headers).end(body);
    };
    try {
      const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost');
      const origin = fixedOrigin ?? originOf(req);
      if (pathname === '/mcp') {
        try {
          // Before the body is read: without the key nobody gets to send one.
          await verifyBearerToken(req.headers.authorization, { verifier });
        } catch (e) {
          if (!(e instanceof OAuthError)) throw e;
          // Every app starts with a request like this, to learn where to sign in; only a wrong key is worth a line.
          if (req.headers.authorization) log('refused a request with a wrong key or an old token');
          const challenge = bearerAuthChallengeResponse(e, { resourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource/mcp` });
          return send({ status: challenge.status, headers: Object.fromEntries(challenge.headers), body: await challenge.text() });
        }
        return await answerMcp(req, res);
      }
      const route = `${req.method === 'HEAD' ? 'GET' : req.method} ${pathname}`;
      const form = async () => new URLSearchParams(await readBody(req));
      if (route === 'GET /.well-known/oauth-protected-resource/mcp' || route === 'GET /.well-known/oauth-protected-resource') return send(oauth.resourceMetadata(origin));
      if (route === 'GET /.well-known/oauth-authorization-server') return send(oauth.serverMetadata(origin));
      if (route === 'POST /register') return send(oauth.register(await readBody(req)));
      if (route === 'GET /authorize') return send(oauth.authorize(searchParams, origin));
      if (route === 'POST /authorize') return send(await oauth.decide(await form(), origin));
      if (route === 'POST /token') return send(oauth.token(await form(), origin));
      send({ status: 404, headers: {}, body: '' });
    } catch (e) {
      if (res.headersSent) return void res.destroy();
      if (e === TOO_LARGE) return send({ status: 413, headers: {}, body: '' });
      log(`error: ${(e as Error).message}`);
      send({ status: 500, headers: {}, body: '' });
    }
  });
  server.on('close', () => void mcp.close());
  await new Promise<void>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EADDRINUSE' ? new RidniaError(`Port ${port} is in use. Choose another with --port.`) : e));
    server.listen(port, host, resolve);
  });
  return server;
}

const TOO_LARGE = new Error('The request is too large');

async function readBody(req: IncomingMessage): Promise<string> {
  const limit = 64 * 1024;
  if (Number(req.headers['content-length']) > limit) throw TOO_LARGE;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw TOO_LARGE;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function readOrigin(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (!url || !/^https?:$/.test(url.protocol) || url.pathname.replace(/^\/mcp$/, '/') !== '/') {
    throw new RidniaError(`--public-url must be the public address, such as https://tree.example.com, not "${text}".`);
  }
  return url.origin;
}

/** The address the client used. A tunnel passes the name on; outside of this computer it is always https, which clients insist on. */
function originOf(req: IncomingMessage): string {
  const host = req.headers.host ?? '';
  if (!/^(?:[\w.-]+|\[[\da-f:]+\])(?::\d+)?$/i.test(host)) return 'https://unknown.invalid';
  const isLocal = /^(?:localhost|127\.[\d.]+|\[::1\])(?::|$)/i.test(host);
  const isHttps = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim() === 'https';
  return new URL(`${isLocal && !isHttps ? 'http' : 'https'}://${host}`).origin;
}
