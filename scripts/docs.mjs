// Writes docs/reference.md from the program itself, so that it cannot go stale. A test compares the two.
//   node scripts/docs.mjs    (run "npm run build" first)
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = join(root, 'dist', 'cli.js');

const code = (text) => `\`${text}\``;
/** One line in a table: no line breaks, and no bar that would end the cell. */
const cell = (text) => text.replaceAll(/\s+/g, ' ').replaceAll('|', '\\|').trim();

function typeOf(schema) {
  if (schema.const !== undefined) return code(JSON.stringify(schema.const));
  if (schema.enum) return schema.enum.map((v) => code(v)).join(', ');
  const { minimum = -Infinity, maximum = Infinity } = schema;
  const isLimited = (n) => Math.abs(n) < Number.MAX_SAFE_INTEGER;
  if (schema.maxLength) return `text up to ${schema.maxLength} characters`;
  return (schema.type ?? 'any') + (isLimited(minimum) ? ` from ${minimum}` : '') + (isLimited(maximum) ? ` to ${maximum}` : '');
}

/** Fields as table rows; the fields of an object follow it, as "source.title". */
function rows(schema, prefix = '') {
  return Object.entries(schema.properties ?? {}).flatMap(([name, field]) => {
    const isNeeded = (schema.required ?? []).includes(name) && field.default === undefined;
    const fallback = field.default === undefined ? '' : ` Default: ${code(JSON.stringify(field.default))}.`;
    const row = `| ${code(prefix + name)}${isNeeded ? ' (required)' : ''} | ${cell(typeOf(field))} | ${cell((field.description ?? '') + fallback)} |`;
    return [row, ...(field.type === 'object' ? rows(field, `${prefix}${name}.`) : [])];
  });
}

function section({ name, description, inputSchema, annotations = {} }) {
  const kind = annotations.readOnlyHint ? 'Reads only.' : annotations.destructiveHint ? 'Changes the file, and may remove something.' : 'Changes the file.';
  const fields = rows(inputSchema);
  return [`### ${code(name)}`, '', `${description} *${kind}*`, '', ...(fields.length > 0 ? ['| Input | Type | Meaning |', '|---|---|---|', ...fields] : ['No input.']), ''].join('\n');
}

export async function reference() {
  const client = new Client({ name: 'docs', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--file', join(tmpdir(), 'ridnia-docs-no-such-file.ged')] }));
  const { tools } = await client.listTools();
  const instructions = client.getInstructions();
  await client.close();
  const help = execFileSync(process.execPath, [cli, '--help'], { encoding: 'utf8' }).trim();
  return `# Reference

Written by \`npm run docs\` from the program itself. Do not edit by hand.

- [MCP tools](#mcp-tools): what an AI can call
- [Instructions for the AI](#instructions-for-the-ai): what the server tells it
- [Command line](#command-line)

## MCP tools

${tools.map(section).join('\n')}
## Instructions for the AI

Sent when an AI connects. With \`--hide-names\` or \`--show-living\` the part about living people differs.

\`\`\`text
${instructions}
\`\`\`

## Command line

\`\`\`text
${help}
\`\`\`
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) writeFileSync(join(root, 'docs', 'reference.md'), await reference());
