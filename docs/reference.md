# Reference

Written by `npm run docs` from the program itself. Do not edit by hand.

- [MCP tools](#mcp-tools): what an AI can call
- [Instructions for the AI](#instructions-for-the-ai): what the server tells it
- [Command line](#command-line)

## MCP tools

### `find_people`

Search the tree by name, place, year or words in notes. Without a query, lists everyone. *Reads only.*

| Input | Type | Meaning |
|---|---|---|
| `query` | text up to 500 characters |  |
| `limit` | integer from 1 to 500 | Default: `50`. |

### `get_person`

Everything recorded about one person: facts, what they are to the user, parents, partners, children and siblings. *Reads only.*

| Input | Type | Meaning |
|---|---|---|
| `person` | text up to 300 characters | Who: an id, "me", or a name that fits one person. Default: `"me"`. |

### `show_tree`

Draw the ancestors or descendants of a person as text. *Reads only.*

| Input | Type | Meaning |
|---|---|---|
| `person` | text up to 300 characters | Whose tree: an id, "me", or a name that fits one person. Default: `"me"`. |
| `direction` | `ancestors`, `descendants` | Default: `"ancestors"`. |
| `depth` | integer from 1 to 50 | Default: `5`. |

### `relationship`

Tell what one person is to another, such as "second cousin once removed", and through whom. *Reads only.*

| Input | Type | Meaning |
|---|---|---|
| `person` (required) | text up to 300 characters | Who: an id, "me", or a name that fits one person. |
| `of` | text up to 300 characters | To whom: an id, "me", or a name that fits one person. Default: `"me"`. |

### `add_person`

Add a relative by what they are to somebody already in the tree. Creates the people missing in between, or fills in one who was there without a name. *Changes the file.*

| Input | Type | Meaning |
|---|---|---|
| `name` (required) | text up to 300 characters | Name in the script the user wrote it in (do not transliterate), in the nominative case, with the surname between slashes: "Микола /Коваль/". A first name alone is fine. |
| `relation` | text up to 500 characters | What the new person is to "of": father, mother, son, daughter, brother, sister, husband, wife, grandfather, "maternal aunt", great-grandmother, or a path such as mother.brother.son. Use "self" to add the user, first of all. Leave out for somebody whose place is not known yet. |
| `of` | text up to 300 characters | Whose relative. Defaults to the user: an id, "me", or a name that fits one person. |
| `coParent` | text up to 300 characters | For a new son or daughter, the other parent: an id, "me", or a name that fits one person. |
| `sex` | `m`, `f` | Only needed when the relation does not tell. |
| `maiden` | text up to 200 characters | Surname at birth, for somebody whose name is given with another surname. Only the surname. |
| `born` | text up to 100 characters | 1932, 1932-05, 1932-05-12, ~1932 (about), "before 1932", "after 1932", 1930..1935, or "julian 1890-05-12" for an old-style date |
| `birthplace` | text up to 500 characters |  |
| `died` | text up to 100 characters | Same formats as born, or "unknown" for somebody who died on a date nobody knows. |
| `deathplace` | text up to 500 characters |  |
| `note` | text up to 100000 characters | Anything else worth keeping: stories, occupation, doubts. Added next to the notes already there. |
| `source` | object | Where the facts in this call come from. Cited for the birth or death given in the call, or for the person if neither is. |
| `source.title` (required) | text up to 1000 characters | What the source is called, such as "Метрична книга, с. Вереміївка, народження 1890" or "Розповідь тітки Ганни", or the id of one in the file, such as "S3". |
| `source.author` | text up to 500 characters |  |
| `source.archive` | text up to 500 characters | The archive, library or person who keeps it. |
| `source.callNumber` | text up to 500 characters | The archive reference: "ф. 127, оп. 1012, спр. 345". |
| `source.page` | text up to 1000 characters | Where in it the fact stands: "арк. 12 зв., запис 7". |
| `source.quote` | text up to 100000 characters | The words of the source, exactly as written. |
| `source.url` | text up to 2000 characters | Address of the scan or page. |
| `allowSameName` | boolean | Only after the user confirmed that this is a namesake and not the same person. |

### `update_person`

Change facts about a person. Fields left out stay as they are; an empty string clears a field. *Changes the file.*

| Input | Type | Meaning |
|---|---|---|
| `person` (required) | text up to 300 characters | Who: an id, "me", or a name that fits one person. |
| `name` | text up to 300 characters |  |
| `sex` | `m`, `f` | Only needed when the relation does not tell. |
| `maiden` | text up to 200 characters | Surname at birth, for somebody whose name is given with another surname. Only the surname. |
| `born` | text up to 100 characters | 1932, 1932-05, 1932-05-12, ~1932 (about), "before 1932", "after 1932", 1930..1935, or "julian 1890-05-12" for an old-style date |
| `birthplace` | text up to 500 characters |  |
| `died` | text up to 100 characters | Same formats as born, or "unknown" for somebody who died on a date nobody knows. |
| `deathplace` | text up to 500 characters |  |
| `note` | text up to 100000 characters | Anything else worth keeping: stories, occupation, doubts. Added next to the notes already there. |
| `source` | object | Where the facts in this call come from. Cited for the birth or death given in the call, or for the person if neither is. |
| `source.title` (required) | text up to 1000 characters | What the source is called, such as "Метрична книга, с. Вереміївка, народження 1890" or "Розповідь тітки Ганни", or the id of one in the file, such as "S3". |
| `source.author` | text up to 500 characters |  |
| `source.archive` | text up to 500 characters | The archive, library or person who keeps it. |
| `source.callNumber` | text up to 500 characters | The archive reference: "ф. 127, оп. 1012, спр. 345". |
| `source.page` | text up to 1000 characters | Where in it the fact stands: "арк. 12 зв., запис 7". |
| `source.quote` | text up to 100000 characters | The words of the source, exactly as written. |
| `source.url` | text up to 2000 characters | Address of the scan or page. |
| `editNote` | object | Replace an existing note, counted from 1 in the order get_person shows. An empty text deletes it. |
| `editNote.number` (required) | integer from 1 |  |
| `editNote.text` (required) | text up to 100000 characters |  |
| `me` | `true` | Mark this person as the user. |

### `link_people`

Connect two people who are both already in the tree. *Changes the file.*

| Input | Type | Meaning |
|---|---|---|
| `person` (required) | text up to 300 characters | Who: an id, "me", or a name that fits one person. |
| `relation` (required) | text up to 500 characters | What "person" is to "of": father, mother, son, daughter, brother, sister, husband, wife, grandfather, "maternal aunt", great-grandmother, or a path such as mother.brother.son. |
| `of` | text up to 300 characters | To whom: an id, "me", or a name that fits one person. Default: `"me"`. |
| `coParent` | text up to 300 characters | When linking a child, the other parent: an id, "me", or a name that fits one person. |

### `unlink_people`

Remove a wrong parent, child or partner link between two people. Both stay in the tree. *Changes the file, and may remove something.*

| Input | Type | Meaning |
|---|---|---|
| `person` (required) | text up to 300 characters | One: an id, "me", or a name that fits one person. |
| `from` (required) | text up to 300 characters | The other: an id, "me", or a name that fits one person. |

### `remove_person`

Delete a person and all links to them. To correct a mistake in their facts, use update_person instead. *Changes the file, and may remove something.*

| Input | Type | Meaning |
|---|---|---|
| `person` (required) | text up to 300 characters | Who: an id, "me", or a name that fits one person. |

### `find_sources`

List the sources described in the file, with the archive reference and how often each is cited. *Reads only.*

| Input | Type | Meaning |
|---|---|---|
| `query` | text up to 500 characters | Words from the title, author, archive or reference. |

### `add_source`

Say where a fact that is already recorded comes from. A source with the same title and reference is used again. *Changes the file.*

| Input | Type | Meaning |
|---|---|---|
| `person` (required) | text up to 300 characters | Whose fact: an id, "me", or a name that fits one person. |
| `about` (required) | `birth`, `death`, `marriage`, `person` | The fact it supports; "person" for the person as a whole. |
| `source` (required) | object |  |
| `source.title` (required) | text up to 1000 characters | What the source is called, such as "Метрична книга, с. Вереміївка, народження 1890" or "Розповідь тітки Ганни", or the id of one in the file, such as "S3". |
| `source.author` | text up to 500 characters |  |
| `source.archive` | text up to 500 characters | The archive, library or person who keeps it. |
| `source.callNumber` | text up to 500 characters | The archive reference: "ф. 127, оп. 1012, спр. 345". |
| `source.page` | text up to 1000 characters | Where in it the fact stands: "арк. 12 зв., запис 7". |
| `source.quote` | text up to 100000 characters | The words of the source, exactly as written. |
| `source.url` | text up to 2000 characters | Address of the scan or page. |
| `partner` | text up to 300 characters | For a marriage, the other one: an id, "me", or a name that fits one person. |

### `remove_source`

Take a source away from one fact. The source itself stays in the file. *Changes the file, and may remove something.*

| Input | Type | Meaning |
|---|---|---|
| `person` (required) | text up to 300 characters | Whose fact: an id, "me", or a name that fits one person. |
| `about` (required) | `birth`, `death`, `marriage`, `person` | The fact it supports; "person" for the person as a whole. |
| `source` (required) | text up to 1000 characters | Id or title of the source. |
| `partner` | text up to 300 characters | For a marriage, the other one: an id, "me", or a name that fits one person. |

### `undo`

Take back the last change made with these tools. Call again to go further back. redo brings it back. *Changes the file, and may remove something.*

No input.

### `redo`

Bring back what undo took back, as long as nothing was changed since. Call again to go further. *Changes the file.*

No input.

## Instructions for the AI

Sent when an AI connects. With `--hide-names` or `--show-living` the part about living people differs.

```text
Ridnia edits the user's family tree in a GEDCOM file, the format genealogy programs share. Act on plain requests such as "add my grandfather Mykola, born 1932" with a single add_person call.

- "of" defaults to the user ("me"). Relations are in English: translate the user's words. Prefer exact ones: "maternal grandfather" or "mother.father" over "grandfather" when the user said which side.
- If a call says that nobody is marked as "me", find the user with find_people, ask if unsure, and call update_person with me: true.
- People missing in between are created without a name. Do not ask for them first; mention them afterwards.
- When a call answers that a request is ambiguous or that the name already exists, do not guess: ask the user, then repeat with one of the offered choices.
- Record only what the user or a source said. Never invent names, dates or places, and never complete a surname from a relative's: "his sister Hanna" is just "Hanna".
- When the user names where a fact comes from, a document, an archive or a relative who told it, pass it as source in the same call, with the archive reference and page if given. For a fact already recorded use add_source. A source is described once: find_sources shows the ones in the file. Never cite something the user did not mention.
- A note is for stories, occupations and doubts. Do not repeat there what the relation or another field already says.
- Write names in the script the user writes in, never transliterated, and in the basic form: "додай діда Миколу Коваля" is the name "Микола Коваль". Mark the surname with slashes: "Микола /Коваль/", "Степан Петрович //" when the surname is not known.
- Pass on the notes and warnings in a result when they matter. undo takes back the last change, and redo brings it back.
- The user has chosen not to send you details of people who may be alive. For them you see the name and relatives, and "hidden" lists what else is recorded. You can still save new facts about them. If the user asks for a hidden detail, say that it is hidden by this setting; do not look for it in the file with other tools.
- Somebody without a date of death counts as living until 110. When the user says that a person has died, record died, "unknown" if the date is not known.
- "unconfirmed" means that a change made somebody count as dead who was hidden before. What was recorded earlier stays hidden until the user runs "ridnia confirm" with the id on the computer with the tree, or "npx -y @p1v2/ridnia confirm" if the command is not installed. Tell the user so; you cannot do it for them.
```

## Command line

```text
ridnia — your family tree in a GEDCOM file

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
```
