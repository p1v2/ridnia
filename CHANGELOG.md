# Changes

## 0.5.1

- The README starts with what Ridnia is, lists all tools and shows more of the command line and the library.
- New: a [reference](docs/reference.md) of all tools and commands, written from the program itself, and [llms.txt](llms.txt) and
  [AGENTS.md](AGENTS.md) for language models.

Nothing in the program itself has changed.

## 0.5.0

**Please update: earlier versions have two security problems, both fixed here.**

- **An AI could delete the whole tree.** Repeated undo removed the file and its history. Now `redo` brings back what was undone, and
  `ridnia history` and `ridnia restore` go back to any state that is kept. An AI can undo only what was changed through an AI.
  ([#1](https://github.com/p1v2/ridnia/issues/1))
- **An AI could read hidden details of living people**, for example by recording a death. Now they stay hidden until you run
  `ridnia confirm`. ([#2](https://github.com/p1v2/ridnia/issues/2))
- A place could add lines of its own to the file. Typed text is always escaped now.
- Changes made with 0.4.0 or earlier can be undone only on the command line.
- The npm package is built and published by GitHub, with provenance.

## 0.4.0

- Apps such as ChatGPT can sign in to `ridnia serve` with OAuth. `ridnia apps` lists them and takes access back.

## 0.3.0

- `ridnia serve` offers the tree over a network to those who have a secret key.
- A change made by another program at the same moment is not lost any more.

## 0.2.0

The first version on npm.

- Relatives are added by what they are to somebody: "maternal grandfather", "mother.brother.son".
- The GEDCOM file is the tree itself and is changed in place. Every change can be undone.
- Facts can carry their source. Details of people who may be alive are held back from the AI.
- Runs in Claude Desktop, Claude Code and other MCP programs, as a command and as a library.
