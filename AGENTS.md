# Working on ridnia

For AI agents and people who change the code. What the program does is in [README.md](README.md), every tool and command in
[docs/reference.md](docs/reference.md).

## Commands

```bash
npm ci
```

```bash
npm test
```

`npm test` builds `dist` and runs `test/*.test.ts` with the test runner of Node.js. The tests import from `dist`, so build before running one
alone: `npm run build && node --test test/tree.test.ts`. Tests need Node.js 22, the program itself has to run on 20.

`npm run typecheck` checks the tests too. `npm run docs` writes `docs/reference.md` again; a test fails when it is out of date, so run it
after changing a tool, its description or `--help`. `npm run mcpb` packs the bundle for Claude Desktop.

## Where things are

| File | What is in it |
|---|---|
| `src/gedcom.ts` | Reads and writes GEDCOM lines. Knows nothing about families |
| `src/tree.ts` | People, families and links; adding, changing, checking; who is hidden |
| `src/family.ts` | The file: one change at a time, history, undo |
| `src/relations.ts` | "maternal aunt" and "дід по батькові" as steps, and the names of relations |
| `src/living.ts` | Who may be alive |
| `src/dates.ts`, `names.ts`, `facts.ts`, `sources.ts`, `render.ts` | One subject each |
| `src/mcp.ts` | The MCP tools and the instructions for the AI |
| `src/http.ts`, `oauth.ts`, `consent.ts`, `key.ts`, `apps.ts` | `ridnia serve` and who may use it |
| `src/cli.ts` | The `ridnia` command |
| `plugin/`, `mcpb/`, `server.json` | Packaging for Claude Code, Claude Desktop and the MCP Registry |

## Rules that must hold

- **The file belongs to the user.** Lines that a change does not concern stay byte for byte as they were.
- **Text from outside goes in through `Gedcom.setText`**, which escapes it. `setValue` is only for values that Ridnia made itself.
- **Nothing hidden gets out.** Whatever an AI can read has to ask `Tree.isShielded` first: results, errors, warnings, search, sources. Ask
  also whether the answer confirms a guess. `test/living.test.ts` shows how this is tested.
- **Nothing is lost.** Every state that is replaced goes to the history first.
- **Expected problems are `RidniaError`** with a message that says what to do next, because an AI acts on it. Anything else is a bug.
- **Few dependencies.** Now there are three: the two packages of the MCP SDK and zod.
- A tool has to be in `src/mcp.ts`, `mcpb/manifest.json` and the table in `README.md`. A test compares them.
- Comments say why, not what. Write plain, short English. Examples use made-up people, never a real family.

## Releases

**Merging a new version into `main` publishes it to npm at once**, makes the tag and the release, and lists it in the MCP Registry. So
change the version only in a pull request for a release:

```bash
npm version 0.6.0 --no-git-tag-version
```

This writes the version to all the files that repeat it. Add what is new to `CHANGELOG.md` in the same pull request.
