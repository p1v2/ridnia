import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { RidniaError } from './errors.ts';
import { Family } from './family.ts';
import { drawTree, personView } from './render.ts';
import type { Change, Tree } from './tree.ts';

const INSTRUCTIONS = `Ridnia edits the user's family tree in a GEDCOM file, the format genealogy programs share. Act on plain requests such as "add my grandfather Mykola, born 1932" with a single add_person call.

- "of" defaults to the user ("me"). Relations are in English: translate the user's words. Prefer exact ones: "maternal grandfather" or "mother.father" over "grandfather" when the user said which side.
- If a call says that nobody is marked as "me", find the user with find_people, ask if unsure, and call update_person with me: true.
- People missing in between are created without a name. Do not ask for them first; mention them afterwards.
- When a call answers that a request is ambiguous or that the name already exists, do not guess: ask the user, then repeat with one of the offered choices.
- Record only what the user or a source said. Never invent names, dates or places, and never complete a surname from a relative's: "his sister Hanna" is just "Hanna".
- A note is for stories, occupations, sources and doubts. Do not repeat there what the relation or another field already says.
- Write names in the script the user writes in, never transliterated, and in the basic form: "додай діда Миколу Коваля" is the name "Микола Коваль". Mark the surname with slashes: "Микола /Коваль/", "Степан Петрович //" when the surname is not known.
- Pass on the notes and warnings in a result when they matter. undo takes back the last change.`;

const facts = {
  sex: z.enum(['m', 'f']).optional().describe('Only needed when the relation does not tell.'),
  maiden: z.string().optional().describe('Surname at birth, for somebody whose name is given with another surname. Only the surname.'),
  born: z.string().optional().describe('1932, 1932-05, 1932-05-12, ~1932 (about), "before 1932", "after 1932", 1930..1935, or "julian 1890-05-12" for an old-style date'),
  birthplace: z.string().optional(),
  died: z.string().optional().describe('Same formats as born, or "unknown" for somebody who died on a date nobody knows.'),
  deathplace: z.string().optional(),
  note: z.string().optional().describe('Anything else worth keeping: stories, occupation, sources, doubts. Added next to the notes already there.'),
};
const ref = (what: string) => z.string().describe(`${what}: an id, "me", or a name that fits one person.`);
const relation = 'father, mother, son, daughter, brother, sister, husband, wife, grandfather, "maternal aunt", great-grandmother, or a path such as mother.brother.son';

export function createServer(family = new Family()): McpServer {
  const server = new McpServer({ name: 'ridnia', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const read = { readOnlyHint: true, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  /** Expected problems go back as text that tells the model what to do; anything else is a bug and is thrown. */
  const reply = (run: () => unknown) => {
    try {
      const value = run();
      return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }] };
    } catch (e) {
      if (!(e instanceof RidniaError)) throw e;
      return { isError: true, content: [{ type: 'text' as const, text: e.message }] };
    }
  };
  const changed = (tree: Tree, change: Change, warnings: string[]) => ({
    person: personView(tree, change.person),
    ...(change.placeholders.length > 0 ? { alsoAdded: change.placeholders.map((id) => tree.label(id)) } : {}),
    ...(change.notes.length > 0 ? { notes: change.notes } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  });

  server.registerTool('find_people', {
    description: 'Search the tree by name, place, year or words in notes. Without a query, lists everyone.',
    inputSchema: z.object({ query: z.string().optional(), limit: z.number().int().min(1).max(500).default(50) }),
    annotations: read,
  }, ({ query, limit }) => reply(() => {
    const tree = family.read();
    const found = tree.find(query);
    return { total: found.length, people: found.slice(0, limit).map((p) => tree.relative(p.id)) };
  }));

  server.registerTool('get_person', {
    description: 'Everything recorded about one person: facts, what they are to the user, parents, partners, children and siblings.',
    inputSchema: z.object({ person: ref('Who').default('me') }),
    annotations: read,
  }, ({ person }) => reply(() => personView(family.read(), person)));

  server.registerTool('show_tree', {
    description: 'Draw the ancestors or descendants of a person as text.',
    inputSchema: z.object({
      person: ref('Whose tree').default('me'),
      direction: z.enum(['ancestors', 'descendants']).default('ancestors'),
      depth: z.number().int().min(1).max(50).default(5),
    }),
    annotations: read,
  }, ({ person, direction, depth }) => reply(() => drawTree(family.read(), person, direction, depth)));

  server.registerTool('relationship', {
    description: 'Tell what one person is to another, such as "second cousin once removed", and through whom.',
    inputSchema: z.object({ person: ref('Who'), of: ref('To whom').default('me') }),
    annotations: read,
  }, ({ person, of }) => reply(() => {
    const tree = family.read();
    const kin = tree.relationship(person, of);
    if (!kin) return 'These two people are not connected in the tree.';
    if (kin.path === 'self') return 'This is the same person.';
    const [who, whom] = [tree.label(tree.resolve(person)), tree.label(tree.resolve(of))];
    const spelled = kin.path.split('.').toReversed().join(' of the ');
    return `${who} is the ${spelled} of ${whom}${kin.name && kin.name !== spelled ? ` (${kin.name})` : ''}.\nFrom ${whom}: ${kin.via.map((p) => p.name).join(' → ')}`;
  }));

  server.registerTool('add_person', {
    description: 'Add a relative by what they are to somebody already in the tree. Creates the people missing in between, or fills in one who was there without a name.',
    inputSchema: z.object({
      name: z.string().describe('Name in the script the user wrote it in (do not transliterate), in the nominative case, with the surname between slashes: "Микола /Коваль/". A first name alone is fine.'),
      relation: z.string().optional().describe(`What the new person is to "of": ${relation}. Use "self" to add the user, first of all. Leave out for somebody whose place is not known yet.`),
      of: ref('Whose relative. Defaults to the user').optional(),
      coParent: ref('For a new son or daughter, the other parent').optional(),
      ...facts,
      allowSameName: z.boolean().optional().describe('Only after the user confirmed that this is a namesake and not the same person.'),
    }),
    annotations: write,
  }, (input) => reply(() => {
    const { result, tree, warnings } = family.change((t) => t.add(input));
    return changed(tree, result, warnings);
  }));

  server.registerTool('update_person', {
    description: 'Change facts about a person. Fields left out stay as they are; an empty string clears a field.',
    inputSchema: z.object({
      person: ref('Who'),
      name: z.string().optional(),
      ...facts,
      editNote: z.object({ number: z.number().int().min(1), text: z.string() }).optional().describe('Replace an existing note, counted from 1 in the order get_person shows. An empty text deletes it.'),
      me: z.literal(true).optional().describe('Mark this person as the user.'),
    }),
    annotations: { ...write, idempotentHint: true },
  }, ({ person, ...input }) => reply(() => {
    const { result, tree, warnings } = family.change((t) => t.update(person, input));
    return changed(tree, { person: result, placeholders: [], notes: [] }, warnings);
  }));

  server.registerTool('link_people', {
    description: 'Connect two people who are both already in the tree.',
    inputSchema: z.object({
      person: ref('Who'),
      relation: z.string().describe(`What "person" is to "of": ${relation}.`),
      of: ref('To whom').default('me'),
      coParent: ref('When linking a child, the other parent').optional(),
    }),
    annotations: write,
  }, (input) => reply(() => {
    const { result, tree, warnings } = family.change((t) => t.link(input));
    return changed(tree, result, warnings);
  }));

  server.registerTool('unlink_people', {
    description: 'Remove a wrong parent, child or partner link between two people. Both stay in the tree.',
    inputSchema: z.object({ person: ref('One'), from: ref('The other') }),
    annotations: { ...write, destructiveHint: true },
  }, ({ person, from }) => reply(() => {
    const { result, tree } = family.change((t) => t.unlink(person, from));
    return { unlinked: [personView(tree, person), personView(tree, from)], ...(result.length > 0 ? { removedWithTheLink: result } : {}) };
  }));

  server.registerTool('remove_person', {
    description: 'Delete a person and all links to them. To correct a mistake in their facts, use update_person instead.',
    inputSchema: z.object({ person: ref('Who') }),
    annotations: { ...write, destructiveHint: true },
  }, ({ person }) => reply(() => family.change((t) => t.remove(person)).result));

  server.registerTool('undo', {
    description: 'Take back the last change. Call again to go further back.',
    inputSchema: z.object({}),
    annotations: { ...write, destructiveHint: true },
  }, () => reply(() => family.undo()));

  return server;
}

export function serve(family?: Family): void {
  serveStdio(() => createServer(family));
}
