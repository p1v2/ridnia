#!/usr/bin/env node
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { RidniaError } from './errors.ts';
import { Family, defaultFile } from './family.ts';
import { drawTree, personView } from './render.ts';
import { Apps } from './apps.ts';
import type { HttpOptions } from './http.ts';
import { createKey, defaultKeyFile, readKey } from './key.ts';
import type { SourceInput } from './sources.ts';
import type { Change, Facts, Relative, Topic, Tree } from './tree.ts';
import { VERSION } from './version.ts';

const HELP = `ridnia — your family tree in a GEDCOM file

  ridnia init "Your Name"                        start a tree with yourself
  ridnia add "Name" --as grandfather [--of who]  add a relative (default: yours)
  ridnia link <who> --as father [--of who]       connect two people in the tree
  ridnia unlink <who> <who>                      remove a link between two people
  ridnia update <who> [facts] [--me]             change facts; "" clears one
  ridnia remove <who>                            delete a person
  ridnia undo [--force]                          take back the last change
  ridnia redo                                    bring back what was undone
  ridnia history                                 list the earlier states that are kept
  ridnia restore <number>                        go to one of them

  ridnia show [who]                              one person and their close family
  ridnia find [words]                            search names, places, notes
  ridnia tree [who] [--down] [--depth 5]         draw ancestors or descendants
  ridnia kin <who> [who]                         what the first is to the second
  ridnia check                                   look for broken links and odd dates

  ridnia sources [words]                         list the sources in the file
  ridnia cite <who> --about birth --source "…"   say where a recorded fact comes from
  ridnia uncite <who> --about birth --source "…" take a source away from a fact

  ridnia mcp                                     serve the tree to an AI over MCP (stdio)
         --show-living                           let the AI see details of people who may be alive
         --hide-names                            hide their names from it too
  ridnia serve [--port 8765] [--host 127.0.0.1]  serve it over a network, to those who have the key
         --public-url https://tree.example.com   its public address, if the proxy in front does not pass it on
  ridnia confirm [who…]                          say that people an AI recorded as dead are, so that it may see
                                                 their details; without names, list who waits for it
  ridnia key [--new]                             show the key, or make a new one, which shuts everybody out
  ridnia apps [--remove <name>]                  list the apps you let in, or take access back

Facts:   --name --maiden --sex m|f --born --birthplace --died --deathplace --note
Source:  --source title --author --archive --call-number --page --quote --url
         given with add or update, or for cite, --about birth|death|marriage|person
Also:    --with who (the other parent of a new child, or the partner in a marriage), --same-name (allow a namesake)
File:    --file path, or RIDNIA_FILE, or ./family.ged, or ~/family.ged
         Works with a file from MyHeritage, Ancestry, Gramps and others: point to it and say who you are
         with ridnia update "Your Name" --me
who:     an id, "me", or a name that fits one person
Names:   mark the surname with slashes if it is not the last word: "Ludwig /van Beethoven/"
`;

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;

function main(): void {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      as: text, of: text, with: text, 'same-name': flag, me: flag, force: flag, down: flag, depth: text, file: text, help: { ...flag, short: 'h' },
      about: text, source: text, author: text, archive: text, 'call-number': text, page: text, quote: text, url: text,
      port: text, host: text, 'public-url': text, new: flag, remove: text,
      'show-living': flag, 'hide-names': flag, version: { ...flag, short: 'v' },
      name: text, maiden: text, sex: text, born: text, birthplace: text, died: text, deathplace: text, note: text,
    },
  }) as { values: Record<string, string | boolean | undefined>; positionals: string[] };

  const value = (key: string) => o[key] as string | undefined;

  const [command, ...args] = positionals;
  if (o.version) return console.log(VERSION);
  if (o.help || command === undefined || command === 'help') return console.log(HELP);
  const arg = (index: number, what: string): string => {
    const a = args[index];
    if (a === undefined) throw new RidniaError(`"ridnia ${command}" needs ${what}. See ridnia --help.`);
    return a;
  };

  const family = new Family(value('file') ?? defaultFile());
  const facts = Object.fromEntries(
    ['name', 'maiden', 'sex', 'born', 'birthplace', 'died', 'deathplace', 'note'].flatMap((k) => (o[k] === undefined ? [] : [[k, value(k)]])),
  ) as Facts;
  const source = value('source') === undefined ? undefined : (Object.fromEntries(
    [['title', 'source'], ['author'], ['archive'], ['callNumber', 'call-number'], ['page'], ['quote'], ['url']].flatMap(([key, option = key]) => (o[option!] === undefined ? [] : [[key, value(option!)]])),
  ) as unknown as SourceInput);
  if (source) facts.source = source;
  const topic = (): Topic => {
    const about = value('about');
    if (about !== 'birth' && about !== 'death' && about !== 'marriage' && about !== 'person') throw new RidniaError('Say what the source is about: --about birth, death, marriage or person.');
    return about;
  };
  const cited = (): SourceInput => {
    if (!source) throw new RidniaError('Name the source: --source "title".');
    return source;
  };

  switch (command) {
    case 'init': {
      const { result, tree } = family.change((t) => t.add({ ...facts, name: arg(0, 'your name'), relation: 'self' }));
      console.log(`Started ${family.file} with ${tree.label(result.person)}.`);
      return;
    }
    case 'add': {
      const input = { ...facts, name: arg(0, 'a name'), relation: value('as'), of: value('of'), coParent: value('with'), allowSameName: o['same-name'] === true };
      const { result, tree, warnings } = family.change((t) => t.add(input));
      return report('Added', tree, result, warnings);
    }
    case 'link': {
      const as = value('as');
      if (!as) throw new RidniaError('Say how they are related, for example --as father.');
      const { result, tree, warnings } = family.change((t) => t.link({ person: arg(0, 'a person'), relation: as, of: value('of'), coParent: value('with') }));
      return report('Linked', tree, result, warnings);
    }
    case 'unlink': {
      const { result } = family.change((t) => t.unlink(arg(0, 'two people'), arg(1, 'two people')));
      return console.log(['Unlinked.', ...result.map((r) => `Removed with the link: ${r}`)].join('\n'));
    }
    case 'update': {
      const { result, tree, warnings } = family.change((t) => t.update(arg(0, 'a person'), { ...facts, me: o.me === true }));
      return report('Updated', tree, result, warnings);
    }
    case 'cite': {
      const { result, tree, warnings } = family.change((t) => t.addSource(arg(0, 'a person'), topic(), cited(), value('with')));
      return report('Updated', tree, result, warnings);
    }
    case 'uncite': {
      const { result, tree, warnings } = family.change((t) => t.removeSource(arg(0, 'a person'), topic(), cited().title, value('with')));
      return report('Updated', tree, result, warnings);
    }
    case 'sources':
      for (const s of family.read().sources(args.join(' '))) {
        console.log(`${[s.title, s.author, s.archive, s.callNumber].filter(Boolean).join('; ')} [${s.id}], cited ${s.cited}×`);
      }
      return;
    case 'remove': {
      const { result, tree } = family.change((t) => t.remove(arg(0, 'a person')));
      console.log(`Removed ${result.removed}.`);
      if (result.unlinked.length > 0) console.log(`No longer linked to them: ${result.unlinked.map((id) => tree.label(id)).join(', ')}.`);
      return;
    }
    case 'history': {
      const states = family.history();
      for (const s of states) console.log(`${s.number}: ${s.people} people, until ${s.replaced.toISOString().slice(0, 16).replace('T', ' ')} UTC`);
      if (states.length === 0) console.log('Nothing was changed yet.');
      return;
    }
    case 'undo':
    case 'redo':
    case 'restore': {
      const { restored, removed, changed } = command === 'undo' ? family.undo(o.force === true) : command === 'redo' ? family.redo() : family.restore(Number(arg(0, 'a number from "ridnia history"')));
      for (const [title, people] of [['Brought back', restored], ['Took out', removed], ['Reverted', changed]] as const) {
        if (people.length > 0) console.log(`${title}: ${people.join(', ')}`);
      }
      return;
    }
    case 'confirm': {
      if (args.length > 0) {
        const { result, tree } = family.change((t) => args.map((who) => t.confirm(who).person));
        return console.log(`Confirmed: ${result.map((id) => tree.label(id)).join(', ')}. An AI sees their details now.`);
      }
      const tree = family.read();
      const waiting = tree.unconfirmed();
      for (const id of waiting) console.log(line(tree.relative(id)));
      console.log(waiting.length === 0 ? 'Nobody waits for a confirmation.' : 'An AI made them count as dead. If that is right, and it may see their details, confirm with: ridnia confirm <id>');
      return;
    }
    case 'show':
      return show(family.read(), args[0]);
    case 'find':
      for (const p of family.read().find(args.join(' '))) console.log(line(family.read().relative(p.id)));
      return;
    case 'tree': {
      const depth = Number(value('depth') ?? 5);
      if (!Number.isInteger(depth) || depth < 1) throw new RidniaError('--depth must be a whole number from 1.');
      return console.log(drawTree(family.read(), args[0], o.down ? 'descendants' : 'ancestors', depth));
    }
    case 'kin': {
      const tree = family.read();
      const [a, b] = [tree.resolve(arg(0, 'a person')), tree.resolve(args[1])];
      const kin = tree.relationship(a, b);
      if (!kin) return console.log(`${tree.label(a)} and ${tree.label(b)} are not connected in the tree.`);
      console.log(`${tree.label(a)} is ${kin.name ?? kin.path} of ${tree.label(b)}.`);
      if (kin.via.length > 2) console.log(kin.via.map((p) => p.name).join(' → '));
      return;
    }
    case 'check': {
      const problems = family.read().check();
      for (const p of problems) console.log(`${p.level}: ${p.message}`);
      if (problems.length === 0) console.log('No problems found.');
      if (problems.some((p) => p.level === 'error')) process.exitCode = 1;
      return;
    }
    case 'mcp':
    case 'serve': {
      // Installers pass their checkboxes as variables. When both are ticked, the stricter one wins.
      const ticked = (variable: string) => /^(true|1|yes|on)$/i.test(process.env[variable]?.trim() ?? '');
      const hideNames = o['hide-names'] === true || ticked('RIDNIA_HIDE_NAMES');
      const showLiving = o['show-living'] === true || ticked('RIDNIA_SHOW_LIVING');
      const living = hideNames ? 'hide' : showLiving ? 'show' : 'names';
      // Loaded only here, so that the other commands start fast.
      if (command === 'mcp') void import('./mcp.ts').then(({ serve }) => serve(family.file, living));
      else {
        const port = Number(value('port') ?? 8765);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RidniaError('--port must be a number from 0 to 65535.');
        startHttp({ file: family.file, living, host: value('host') ?? '127.0.0.1', port, ...(value('public-url') ? { url: value('public-url')! } : {}) }).catch(fail);
      }
      return;
    }
    case 'key':
      if (!o.new) return console.log(readKey());
      console.log(createKey());
      for (const app of new Apps().list()) new Apps().remove(app.id);
      return;
    case 'apps': {
      const apps = new Apps();
      const which = value('remove');
      if (which !== undefined) {
        const gone = apps.remove(which);
        if (gone.length === 0) throw new RidniaError(`No app called "${which}" was let in. "ridnia apps" lists them.`);
        return console.log(`Took back the access of ${gone.map((a) => a.name).join(', ')}.`);
      }
      const all = apps.list();
      for (const a of all) console.log(`${a.name} [${a.id}], allowed ${a.since}, last used ${a.used}`);
      if (all.length === 0) console.log('No app has been let in. Programs that use the key itself are not listed.');
      return;
    }
    default:
      throw new RidniaError(`Unknown command "${command}". See ridnia --help.`);
  }
}

async function startHttp(options: HttpOptions & { file: string }): Promise<void> {
  const { serveHttp } = await import('./http.ts');
  if (!process.env.RIDNIA_KEY?.trim() && !existsSync(defaultKeyFile())) {
    createKey();
    console.error(`Made a secret key in ${defaultKeyFile()}. Show it with: ridnia key`);
  }
  const server = await serveHttp({ ...options, log: (text) => console.error(`${new Date().toISOString()} ${text}`) });
  const address = server.address() as AddressInfo;
  console.error(`Serving ${options.file} at http://${address.family === 'IPv6' ? `[${address.address}]` : address.address}:${address.port}/mcp`);
  if (!/^(127\.|::1$)/.test(address.address)) {
    console.error('Other computers can connect, and plain http sends the key and the tree unprotected. Put https in front of it.');
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close().closeAllConnections());
}

const line = (p: Relative) => `${p.name}${p.years ? ` (${p.years})` : ''} [${p.id}]`;

function report(verb: string, tree: Tree, change: Change, warnings: string[]): void {
  const kin = tree.me === undefined || tree.me === change.person ? undefined : tree.relationship(change.person, 'me');
  console.log(`${verb} ${line(tree.relative(change.person))}${kin ? `, your ${kin.name ?? kin.path}` : ''}.`);
  if (change.placeholders.length > 0) console.log(`Also added: ${change.placeholders.map((id) => tree.label(id)).join(', ')}.`);
  for (const note of change.notes) console.log(`note: ${note}`);
  for (const warning of warnings) console.log(`warning: ${warning}`);
}

function show(tree: Tree, ref?: string): void {
  const { id, name, years: _, ...rest } = personView(tree, ref);
  console.log(`${name} [${id}]`);
  for (const [key, value] of Object.entries(rest)) {
    if (!Array.isArray(value)) console.log(`  ${key}: ${value === true ? 'yes' : String(value)}`);
    for (const item of Array.isArray(value) ? (value as (string | Relative)[]) : []) {
      if (typeof item === 'string') console.log(`  ${key}: ${item}`);
      else {
        const { id: _, name: _name, years: _years, ...more } = item;
        const extra = Object.entries(more).map(([k, v]) => `, ${k} ${String(v)}`).join('');
        console.log(`  ${key}: ${line(item)}${extra}`);
      }
    }
  }
}

function fail(e: unknown): void {
  // parseArgs explains a mistyped option well enough in its own words.
  if (!(e instanceof RidniaError) && !String((e as NodeJS.ErrnoException).code).startsWith('ERR_PARSE_ARGS')) throw e;
  console.error((e as Error).message);
  process.exitCode = 1;
}

try {
  main();
} catch (e) {
  fail(e);
}
