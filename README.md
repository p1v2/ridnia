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
- Every change can be undone.

## Start

Not on npm yet, so build it first (Node.js 22.18 or newer):

```bash
git clone https://github.com/p1v2/ridnia.git && cd ridnia && npm install && npm run build && npm link
```

**With a tree you already have.** Export GEDCOM from MyHeritage, Ancestry, Gramps or another program, save it as
`~/family.ged`, and say who you are:

```bash
ridnia update "Your Name" --me
```

**From nothing:**

```bash
ridnia init "Your Name"
```

Then connect your AI. For Claude Code:

```bash
claude mcp add ridnia -- ridnia mcp
```

For Claude Desktop, Cursor and other MCP clients:

```json
{
  "mcpServers": {
    "ridnia": { "command": "ridnia", "args": ["mcp", "--file", "/path/to/family.ged"] }
  }
}
```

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

The file is `--file`, else `RIDNIA_FILE`, else `./family.ged`, else `~/family.ged`. Earlier versions, for undo, are in a hidden
`.family.ged.history` folder next to it.

## Command line

`ridnia --help` lists everything. Relations work in English and Ukrainian:

```bash
ridnia add "Микола Коваль" --as "дід по батькові" --born 1932
```

```bash
ridnia tree
```

## Library

```ts
import { Family } from 'ridnia';

const family = new Family('family.ged');
family.change((tree) => tree.add({ name: 'Mykola Koval', relation: 'paternal grandfather', born: '1932' }));
```

## Privacy

Ridnia makes no network requests. The AI you connect does see what it reads from the tree, including living relatives,
so its provider's privacy terms apply. Use a local model if that matters to you.

## Limits

- Ridnia writes names, sex, births, deaths, notes and family links. It shows everything else but cannot change it yet, including
  weddings, occupations, sources and photos.
- Adoptive and foster parents in the file are shown. New ones cannot be added yet.
- No sync with FamilySearch or MyHeritage. To bring changes back there, upload the file.

## Author

[Vitalii Pavliuk](https://www.vitalii.tech) (Віталій Павлюк), backend engineer and AI researcher.
[Telegram](https://t.me/pavliuk96) · [LinkedIn](https://www.linkedin.com/in/vitalii-pavliuk/) · [GitHub](https://github.com/p1v2)

## License

[MIT](LICENSE)
