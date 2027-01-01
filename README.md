# ridnia

*рідня — kin, one's own people*

Edit your family tree by talking to an AI. The tree is a GEDCOM file, the format that genealogy programs share.

> **You:** add my grandfather Mykola Koval, born 1932
> **AI:** On your father's side or your mother's?
> **You:** father's
> **AI:** Added. Your father is in the tree without a name for now. What is he called?

Ridnia is an MCP server, a command line tool and a TypeScript library. The AI says *what somebody is to somebody*
("grandfather", "maternal aunt", "mother.brother.son"), and Ridnia works out where that person goes:

- People missing in between are created without a name, and filled in when you learn who they were.
- If a request fits two places, nothing is written. The AI gets the exact choices and asks you.
- A change that would break the tree, such as somebody becoming their own ancestor, is refused. Odd dates are reported.
- Every change can be undone, and every undo taken back.
- Facts can carry their source, down to the archive reference and page.
- Details of people who may be alive are held back from the AI.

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
    "ridnia": { "command": "npx", "args": ["-y", "@p1v2/ridnia", "mcp", "--file", "/path/to/family.ged"] }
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

## Command line

The command line runs on your computer and shows everything.


`ridnia --help` lists everything. Relations work in English and Ukrainian:

```bash
ridnia add "Микола Коваль" --as "дід по батькові" --born 1932
```

```bash
ridnia tree
```

## Library

```ts
import { Family } from '@p1v2/ridnia';

const family = new Family('family.ged');
family.change((tree) => tree.add({ name: 'Mykola Koval', relation: 'paternal grandfather', born: '1932', source: { title: 'Family Bible' } }));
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

## Author

[Vitalii Pavliuk](https://www.vitalii.tech) (Віталій Павлюк), backend engineer and AI researcher.
[Telegram](https://t.me/pavliuk96) · [LinkedIn](https://www.linkedin.com/in/vitalii-pavliuk/) · [GitHub](https://github.com/p1v2)

## License

[MIT](LICENSE)
