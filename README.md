# ridnia

[![npm](https://img.shields.io/npm/v/@p1v2/ridnia)](https://www.npmjs.com/package/@p1v2/ridnia)
[![tests](https://github.com/p1v2/ridnia/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/p1v2/ridnia/actions/workflows/test.yml)
[![license](https://img.shields.io/npm/l/@p1v2/ridnia)](https://github.com/p1v2/ridnia/blob/main/LICENSE)

**Edit your family tree by talking to an AI.** Ridnia (*рідня*, Ukrainian for kin) is an MCP server, a command line tool and a TypeScript
library. They all work on one GEDCOM file, the format that genealogy programs share.

![A chat on the left: "Add my grandfather Mykola Koval, born 1932, my father's father." On the right, the tree in family.ged now has Mykola Koval as the father of Petro Koval, the father of Taras Koval.](https://raw.githubusercontent.com/p1v2/ridnia/main/docs/hero.svg)

| In short | |
|---|---|
| **For** | People who research their family and want to write it down in plain words |
| **Works with** | Claude Desktop, Claude Code, ChatGPT, Cursor and other programs that speak MCP (Model Context Protocol) |
| **Your data** | One `.ged` file on your computer, GEDCOM 5.5, 5.5.1 or 7.0. No account and no database |
| **From other programs** | Opens files from MyHeritage, Ancestry, Gramps and others, and keeps what it does not know as it is |
| **Living people** | Their dates, places, notes and sources are held back from the AI by default |
| **Mistakes** | Every change can be undone. A change that would break the tree is refused |
| **Package** | [`@p1v2/ridnia`](https://www.npmjs.com/package/@p1v2/ridnia) on npm, Node.js 20 or newer, MIT |
| **It does not** | Search archives, sync with FamilySearch or MyHeritage, or show the tree in a window of its own |

Contents: [Install](#install) · [Start](#start) · [Tools](#tools-for-the-ai) · [Command line](#command-line) · [Library](#library) ·
[The file](#the-file) · [Sources](#sources) · [Living people](#living-people) · [Privacy](#privacy) · [Limits](#limits) · [More](#more)

## How it works

The AI does not touch the file itself. It says *what somebody is to somebody* ("grandfather", "maternal aunt", "mother.brother.son"),
and Ridnia works out where that person goes.

> **You:** add my grandfather Mykola Koval, born 1932
>
> **AI:** On your father's side or your mother's?
>
> **You:** father's
>
> **AI:** Added. Your father is in the tree without a name for now. What is he called?

- People missing in between are created without a name, and filled in when you learn who they were.
- If a request fits two places, nothing is written. The AI gets the exact choices and asks you.
- A change that would break the tree, such as somebody becoming their own ancestor, is refused. Odd dates are reported.
- Every change can be undone, and every undo taken back.
- Facts can carry their source, down to the archive reference and page.

## Install

**Claude Desktop.** Download `ridnia.mcpb` from the [latest release](https://github.com/p1v2/ridnia/releases/latest) and open it.
Claude shows what it does and asks for your family tree file.

**Claude Code.** You need Node.js 20 or newer. Claude asks for your family tree file when you install.

```
/plugin install ridnia --marketplace p1v2/ridnia
```

**Cursor and other programs.** Add an MCP server. You need Node.js 20 or newer.

```json
{
  "mcpServers": {
    "ridnia": {
      "command": "npx",
      "args": ["-y", "@p1v2/ridnia", "mcp", "--file", "/path/to/family.ged"]
    }
  }
}
```

**Command line.**

```bash
npm install -g @p1v2/ridnia
```

**ChatGPT, claude.ai, a phone, Claude Duet.** Run `ridnia serve` on a computer that is always on, such as a Raspberry Pi. It offers the
tree over the network to the apps you let in, by signing in or with a secret key. See [the guide](https://github.com/p1v2/ridnia/blob/main/docs/remote.md).

## Start

**With a tree you already have.** Export GEDCOM from MyHeritage, Ancestry, Gramps or another program and give Ridnia a copy.
Then tell the AI who you are: "I am Taras Koval, find me in the tree".

**From nothing.** Say "start my family tree, I am Taras Koval, born 1990".

Now say "add my mother Olena, born 1962 in Lviv", tell a longer family story, or ask "who is Hanna to me?".

## Tools for the AI

| Tool | What it does |
|---|---|
| `find_people` | Searches by name, place, year or words in notes |
| `get_person` | Shows everything recorded about one person, and their close family |
| `show_tree` | Draws ancestors or descendants as text |
| `relationship` | Tells what one person is to another, and through whom |
| `add_person` | Adds a relative by what they are to somebody in the tree |
| `update_person` | Changes names, dates, places, notes |
| `link_people` | Connects two people who are in the tree already |
| `unlink_people` | Removes a wrong link between two people |
| `remove_person` | Deletes a person and the links to them |
| `find_sources` | Lists the sources in the file |
| `add_source` | Says where a recorded fact comes from |
| `remove_source` | Takes a source away from a fact |
| `undo` | Takes back the last change made by an AI |
| `redo` | Brings back what was undone |

Every input of every tool is in the [reference](https://github.com/p1v2/ridnia/blob/main/docs/reference.md).

## Command line

The command line runs on your computer and shows everything, living people too.

```bash
ridnia init "Taras Koval" --born 1990
```

```bash
ridnia add "Mykola Koval" --as "paternal grandfather" --born 1932 --died 2004
```

With a few more relatives, `ridnia tree` draws:

```text
Taras Koval (1990 –) [I1]
├─ father: Petro Koval (1961 –) [I2]
│  ├─ father: Mykola Koval (1932 – 2004) [I3]
│  └─ mother: Hanna Lys (1935 –) [I4]
└─ mother: Olena Koval (1962 –) [I5]
```

Relations work in English and Ukrainian: `--as "дід по батькові"`. All commands are in `ridnia --help` and in the
[reference](https://github.com/p1v2/ridnia/blob/main/docs/reference.md#command-line).

## Library

```ts
import { drawTree, Family } from '@p1v2/ridnia';

const family = new Family('family.ged');

// Everything in one change is written together, or not at all.
family.change((tree) => {
  tree.add({ name: 'Taras Koval', relation: 'self', born: '1990' });
  tree.add({ name: 'Mykola Koval', relation: 'paternal grandfather', born: '1932', source: { title: 'Family Bible' } });
});

const tree = family.read();
tree.find('mykola'); // [{ id: 'I3', name: 'Mykola Koval', born: '1932', … }]
tree.relationship('Mykola Koval', 'me')?.name; // 'grandfather'
console.log(drawTree(tree));

family.undo();
```

`Family` is the file: `read`, `change`, `undo`, `redo`, `history`, `restore`. `Tree` is what is in it: `add`, `update`, `link`, `unlink`,
`remove`, `addSource`, `find`, `relationship`, `check`. A problem that the caller can solve is thrown as a `RidniaError` whose message says
how, and a request that fits several places as an `AmbiguousError` with its `choices`. `createServer` and `serveHttp` are the MCP servers.

## The file

There is no import and no database: Ridnia edits the `.ged` file itself, and you can open it in any genealogy program.

- Lines it does not need to change stay exactly as they were, byte for byte. Sources, photos, events and the private tags of
  other programs are safe, and the AI can read them.
- It reads and writes GEDCOM 5.5, 5.5.1 and 7.0, keeps the version of your file, and creates new files as 5.5.1.
- Files must be UTF-8 or UTF-16. Old ANSEL and ANSI files are refused, so export them again as UTF-8.
- "Me" is kept as a `_ROOT` line in the header. Other programs may drop it when they save the file.

Dates are typed as `1932`, `1932-05`, `1932-05-12`, `~1932`, `before 1932`, `after 1932`, `1930..1935`, `julian 1890-05-12` or
`unknown` for a death, and written in GEDCOM's own form.

The file is `--file`, else `RIDNIA_FILE`, else `./family.ged`, else `~/family.ged`. Earlier versions are in a hidden
`.family.ged.history` folder next to it: the last 100, what was undone, and the first of each day for good. `ridnia history` lists
them and `ridnia restore` goes back to any of them. An AI can only take back what was changed through an AI.

## Sources

Say where a fact comes from, and it is cited:

> Mykola was born on 12 May 1890, old style. Parish register of Veremiivka, TsDIAK, fond 127, opys 1012, sprava 345, folio 12v.

Ridnia writes a GEDCOM source with its archive and reference, and cites it for the birth with the page. The same book is described
once however often you use it. If you change a date that already had a source, you are told to check whether it still holds.

## Living people

An AI service sees everything its tools return. So by default Ridnia does not return the dates, places, notes and sources of people
who may be alive, only their names and how they are related. The AI knows that something is recorded, but not what.

- Hide names too with `ridnia mcp --hide-names`: the AI sees "living aunt of the user". Names you say yourself still work.
- Show everything with `ridnia mcp --show-living`.
- In Claude Desktop these are two switches in the settings of the extension.

Somebody counts as living until a death is recorded, or until they would be 110. Where years are missing, relatives' years are used,
and in doubt the person counts as living.

An AI can record a death, but that alone does not show it what was hidden before. You confirm it on your computer first:

```bash
ridnia confirm
```

This lists who is waiting, and `ridnia confirm I12` confirms one. Without an installed `ridnia`, use `npx -y @p1v2/ridnia confirm`. In the
file such people are marked with a `_RIDNIA_HELD` line. Warnings about the dates of hidden people are not given to the AI either;
`ridnia check` shows them.

With `--hide-names` an AI can still check a guess: when it asks for "Olena", it learns whether there is an Olena. Otherwise it could
not find the people you name.

This is about what Ridnia tells. It cannot hide what you type yourself, or what the notes and sources of a dead person say about the
living. An AI that can open files, such as Claude Code, could also read the family file directly. Forbid that in
`~/.claude/settings.json`, which covers the usual ways of reading a file though not every one:

```json
{ "permissions": { "deny": ["Read(~/family.ged)", "Read(~/.family.ged.history/**)"] } }
```

## Privacy

Ridnia collects nothing and keeps the tree and its earlier versions only on your computer. It makes no network requests, and listens on
a network only if you run `ridnia serve`, which makes
[one kind of request](https://github.com/p1v2/ridnia/blob/main/docs/remote.md#safety). What its tools return goes to the AI you
connect, under that provider's terms. See [Living people](#living-people) for what is held back.

## Limits

- Ridnia writes names, sex, births, deaths, notes, sources and family links. It shows everything else but cannot change it yet,
  including weddings, occupations and photos.
- Adoptive and foster parents in the file are shown. New ones cannot be added yet.
- No sync with FamilySearch or MyHeritage. MyHeritage [makes a new tree](https://www.myheritage.com/help/en/articles/12851241-can-i-move-my-family-tree-from-one-family-site-to-another)
  from an uploaded file and does not update the old one, so once you use Ridnia, your file is the main tree and the site is a copy.
- Old-style (Julian) dates are written as GEDCOM asks. MyHeritage has been [reported](https://github.com/DenisSergeevitch/ex-ussr-kinship-research/pull/284)
  to leave them empty on import.

## More

- [Reference](https://github.com/p1v2/ridnia/blob/main/docs/reference.md): every tool, input and command
- [Your tree from ChatGPT, Claude, a phone and other computers](https://github.com/p1v2/ridnia/blob/main/docs/remote.md): `ridnia serve`, signing in, safety
- [Changes](https://github.com/p1v2/ridnia/blob/main/CHANGELOG.md) in each version
- [Working on the code](https://github.com/p1v2/ridnia/blob/main/AGENTS.md), for people and for AI agents
- [llms.txt](https://github.com/p1v2/ridnia/blob/main/llms.txt): the same in short, for language models
- [Questions and problems](https://github.com/p1v2/ridnia/issues)

## Author

[Vitalii Pavliuk](https://www.vitalii.tech) (Віталій Павлюк), backend engineer and AI researcher.
[Telegram](https://t.me/pavliuk96) · [LinkedIn](https://www.linkedin.com/in/vitalii-pavliuk/) · [GitHub](https://github.com/p1v2)

## License

[MIT](https://github.com/p1v2/ridnia/blob/main/LICENSE)
