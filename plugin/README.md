# Ridnia for Claude Code

Edit your family tree by talking to Claude. Say "add my grandfather Mykola, born 1932" and he is added in the right place of your
GEDCOM file, the format that MyHeritage, Ancestry, Gramps and other genealogy programs share.

```
/plugin install ridnia --marketplace p1v2/ridnia
```

**What it runs.** The plugin starts one local MCP server with `npx`, which downloads the exact version of the
[@p1v2/ridnia](https://www.npmjs.com/package/@p1v2/ridnia) package named in `.mcp.json` from the npm registry the first time. It needs Node.js 20
or newer. There are no hooks, commands or background jobs.

**What it reads and writes.** Only the family tree file you choose in the settings, and a hidden folder next to it with earlier
versions for undo.

**What it sends.** The server makes no network requests and collects nothing. What its tools return goes to Claude as part of your
conversation. Dates, places, notes and sources of people who may be alive are left out unless you turn that off in the settings.

The full description is in the [main README](https://github.com/p1v2/ridnia#readme).
