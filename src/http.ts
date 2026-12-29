import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { bearerAuthChallengeResponse, createMcpHandler, OAuthError, OAuthErrorCode, verifyBearerToken } from '@modelcontextprotocol/server';
import { RidniaError } from './errors.ts';
import { createServer } from './mcp.ts';
import type { LivingRule } from './tree.ts';

const SHORTEST_KEY = 32;
const MCP_PATH = '/mcp';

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

export interface HttpOptions {
  file?: string;
  living?: LivingRule;
  /** Defaults to this computer only. Something that speaks HTTPS has to stand in front before the outside world can connect. */
  host?: string;
  port?: number;
  /** Asked for on every request, so a new key counts at once. */
  key?: () => string;
  log?: (line: string) => void;
}

/** Serve the tree over MCP on a network. Every request has to carry the key as "Authorization: Bearer <key>". */
export async function serveHttp({ file, living, host = '127.0.0.1', port = 8765, key = readKey, log = () => {} }: HttpOptions = {}): Promise<Server> {
  key(); // Fail now rather than on the first request.
  const verifier = {
    async verifyAccessToken(token: string) {
      // Comparing digests takes the same time whatever the token is, so timing tells nothing about the key.
      if (!timingSafeEqual(digest(token), digest(key()))) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Wrong key');
      return { token, clientId: 'owner', scopes: [], expiresAt: Math.floor(Date.now() / 1000) + 60 };
    },
  };
  const mcp = createMcpHandler(() => createServer(file, living), { onerror: (e) => log(`error: ${e.message}`) });
  const answer = toNodeHandler(mcp, { maxRequestBodySize: 1024 * 1024, onerror: (e) => log(`error: ${e.message}`) });

  // A browser never adds this key by itself, so a web page cannot reach the tree through its visitor, and Origin needs no check.
  const server = createHttpServer(async (req, res) => {
    const refuse = (status: number, body = '', headers: Record<string, string> = {}) => {
      // The rest of a refused request is not read, so the connection cannot be used again.
      res.writeHead(status, { ...headers, connection: 'close' }).end(body);
    };
    try {
      if (req.url?.split('?')[0] !== MCP_PATH) return refuse(404);
      try {
        // Before the body is read: without the key nobody gets to send one.
        await verifyBearerToken(req.headers.authorization, { verifier });
      } catch (e) {
        if (!(e instanceof OAuthError)) throw e;
        log('refused a request without the right key');
        const challenge = bearerAuthChallengeResponse(e);
        return refuse(challenge.status, await challenge.text(), Object.fromEntries(challenge.headers));
      }
      await answer(req, res);
    } catch (e) {
      log(`error: ${(e as Error).message}`);
      if (res.headersSent) res.destroy();
      else refuse(500);
    }
  });
  server.on('close', () => void mcp.close());
  await new Promise<void>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EADDRINUSE' ? new RidniaError(`Port ${port} is in use. Choose another with --port.`) : e));
    server.listen(port, host, resolve);
  });
  return server;
}
