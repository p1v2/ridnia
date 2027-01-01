import { createHash } from 'node:crypto';
import type { Reply } from './oauth.ts';
import type { LivingRule } from './tree.ts';

const escape = (text: string) => text.replaceAll(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
:root{color-scheme:light dark;--ink:#1d2320;--dim:#5b655f;--paper:#f6f5f1;--card:#fff;--line:#d9d8d0;--leaf:#2f6b4a;--bad:#a4352a}
@media(prefers-color-scheme:dark){:root{--ink:#eceee9;--dim:#a3ada6;--paper:#151816;--card:#1e2320;--line:#38403b;--leaf:#7cc49c;--bad:#f0968b}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:var(--paper);color:var(--ink);font:17px/1.5 system-ui,sans-serif}
main{width:100%;max-width:430px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:28px}
h1{font-size:23px;line-height:1.25;margin:0 0 14px;overflow-wrap:anywhere}
p{margin:0 0 14px}.dim{color:var(--dim);font-size:15px}.bad{color:var(--bad);font-weight:600;margin-top:12px}
label{display:block;font-weight:600;margin:20px 0 6px}
input[type=password]{width:100%;font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:8px;background:var(--paper);color:inherit}
input:focus-visible,button:focus-visible{outline:3px solid var(--leaf);outline-offset:2px}
.row{display:flex;gap:10px;margin-top:20px}
button{flex:1;font:inherit;font-weight:600;padding:11px;border-radius:8px;border:1px solid var(--line);background:none;color:inherit;cursor:pointer}
button.yes{background:var(--leaf);border-color:var(--leaf);color:var(--card)}
code{font-size:.92em}`;
const STYLE_HASH = createHash('sha256').update(STYLE).digest('base64');

/** Wrap a page. It loads nothing, cannot be shown inside another page, and may only send its form here. */
function page(status: number, title: string, body: string, formTargets = ''): Reply {
  return {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'content-security-policy': `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; form-action 'self'${formTargets}; frame-ancestors 'none'; base-uri 'none'`,
    },
    body: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${escape(title)}</title><style>${STYLE}</style></head>
<body><main>${body}</main></body></html>
`,
  };
}

export const errorPage = (title: string, text: string): Reply => page(400, title, `<h1>${escape(title)}</h1><p>${escape(text)}</p>`);

const LIVING: Record<LivingRule, string> = {
  names: 'It does not get the dates, places and notes of people who may be alive, only their names.',
  hide: 'It does not get the names or details of people who may be alive, only how they are related.',
  show: 'It also gets the details of living people.',
};

export interface Consent {
  /** What the app asked for. It is sent along with the form and checked again. */
  query: URLSearchParams;
  redirect: URL;
  isDevice: boolean;
  living: LivingRule;
  isWrong?: boolean;
}

export function consentPage({ query, redirect, isDevice, living, isWrong }: Consent): Reply {
  const isWeb = redirect.protocol === 'https:';
  const who = isWeb ? redirect.host : isDevice ? 'an app on this device' : `the app ${redirect.protocol}//${redirect.host}`;
  const carried = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']
    .flatMap((name) => query.getAll(name).map((value) => `<input type="hidden" name="${name}" value="${escape(value)}">`));
  const warning = isWeb
    ? `Allow this only if you were just connecting Ridnia at ${escape(redirect.host)}.`
    : 'Any program on this device could ask for this. Allow it only if you were just connecting Ridnia in an app here.';
  const title = `Let ${who} use your family tree?`;
  // Browsers apply form-action to where the answer leads as well.
  const target = isWeb || isDevice ? redirect.origin : redirect.protocol;
  return page(isWrong ? 403 : 200, title, `<h1>${escape(title)}</h1>
<p>It will be able to read and change the tree until you take the access back. ${LIVING[living]}</p>
<p class="dim">${warning}</p>
<form method="post" action="/authorize">${carried.join('')}
<input type="text" name="username" value="ridnia" autocomplete="username" hidden>
<label for="key">Secret key</label>
<input id="key" name="key" type="password" autocomplete="current-password" autofocus aria-describedby="help"${isWrong ? ' aria-invalid="true"' : ''}>
${isWrong ? '<p class="bad" role="alert">This is not the key.</p>' : ''}
<p class="dim" id="help">On the computer that runs Ridnia, <code>ridnia key</code> shows it.</p>
<div class="row"><button class="yes" name="answer" value="allow">Allow</button><button name="answer" value="deny">Do not allow</button></div>
</form>`, ` ${target}`);
}
