#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { RidniaError } from './errors.ts';
import { Family, defaultFile } from './family.ts';
import { drawTree, personView } from './render.ts';
import type { Change, Facts, Relative, Tree } from './tree.ts';

const HELP = `ridnia — your family tree in a GEDCOM file

  ridnia init "Your Name"                        start a tree with yourself
  ridnia add "Name" --as grandfather [--of who]  add a relative (default: yours)
  ridnia link <who> --as father [--of who]       connect two people in the tree
  ridnia unlink <who> <who>                      remove a link between two people
  ridnia update <who> [facts] [--me]             change facts; "" clears one
  ridnia remove <who>                            delete a person
  ridnia undo [--force]                          take back the last change

  ridnia show [who]                              one person and their close family
  ridnia find [words]                            search names, places, notes
  ridnia tree [who] [--down] [--depth 5]         draw ancestors or descendants
  ridnia kin <who> [who]                         what the first is to the second
  ridnia check                                   look for broken links and odd dates

  ridnia mcp                                     serve the tree to an AI over MCP (stdio)

Facts:   --name --maiden --sex m|f --born --birthplace --died --deathplace --note
Also:    --with who (the other parent of a new child), --same-name (allow a namesake)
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
      name: text, maiden: text, sex: text, born: text, birthplace: text, died: text, deathplace: text, note: text,
    },
  }) as { values: Record<string, string | boolean | undefined>; positionals: string[] };

  const value = (key: string) => o[key] as string | undefined;

  const [command, ...args] = positionals;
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
      return report('Updated', tree, { person: result, placeholders: [], notes: [] }, warnings);
    }
    case 'remove': {
      const { result, tree } = family.change((t) => t.remove(arg(0, 'a person')));
      console.log(`Removed ${result.removed}.`);
      if (result.unlinked.length > 0) console.log(`No longer linked to them: ${result.unlinked.map((id) => tree.label(id)).join(', ')}.`);
      return;
    }
    case 'undo': {
      const { restored, removed, changed } = family.undo(o.force === true);
      for (const [title, people] of [['Brought back', restored], ['Took out', removed], ['Reverted', changed]] as const) {
        if (people.length > 0) console.log(`${title}: ${people.join(', ')}`);
      }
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
      // Loaded only here, so that the other commands start fast.
      void import('./mcp.ts').then(({ serve }) => serve(family));
      return;
    default:
      throw new RidniaError(`Unknown command "${command}". See ridnia --help.`);
  }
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

try {
  main();
} catch (e) {
  // parseArgs explains a mistyped option well enough in its own words.
  if (!(e instanceof RidniaError) && !String((e as NodeJS.ErrnoException).code).startsWith('ERR_PARSE_ARGS')) throw e;
  console.error((e as Error).message);
  process.exitCode = 1;
}
