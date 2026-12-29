// Keeps the version in one place, package.json, and packs the bundle for Claude Desktop.
//   node scripts/release.mjs sync    write the version everywhere it is repeated
//   node scripts/release.mjs mcpb    build build/ridnia.mcpb (run "npm run build" first)
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

process.chdir(new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const { name, version } = json('package.json');

function sync() {
  writeFileSync('src/version.ts', `/** Written by scripts/release.mjs from package.json. */\nexport const VERSION = '${version}';\n`);
  const edit = (file, change) => {
    if (!existsSync(file)) return;
    const data = json(file);
    change(data);
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  };
  edit('mcpb/manifest.json', (m) => (m.version = version));
  edit('server.json', (s) => {
    s.version = version;
    for (const p of s.packages) Object.assign(p, { identifier: name, version });
  });
  edit('plugin/.claude-plugin/plugin.json', (p) => (p.version = version));
  edit('plugin/.mcp.json', (m) => (m.mcpServers.ridnia.args = ['-y', `${name}@${version}`, 'mcp']));
}

async function mcpb() {
  const out = 'build/mcpb';
  rmSync(out, { recursive: true, force: true });
  mkdirSync(`${out}/server`, { recursive: true });
  const { metafile } = await build({
    entryPoints: ['dist/cli.js'], outfile: `${out}/server/ridnia.mjs`, bundle: true, platform: 'node', target: 'node20', format: 'esm', metafile: true, logLevel: 'warning',
  });
  cpSync('mcpb/manifest.json', `${out}/manifest.json`);
  cpSync('LICENSE', `${out}/LICENSE`);
  cpSync('README.md', `${out}/README.md`);

  // The bundle contains other people's code, so their licenses go with it.
  const packages = [...new Set(Object.keys(metafile.inputs).flatMap((f) => /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1] ?? []))].sort();
  const notices = packages.map((name) => {
    const dir = `node_modules/${name}`;
    const file = readdirSync(dir).find((f) => /^licen[sc]e/i.test(f));
    const { version: v, license } = json(`${dir}/package.json`);
    return `${name} ${v} (${license})\n\n${file ? readFileSync(`${dir}/${file}`, 'utf8').trim() : ''}\n`;
  });
  writeFileSync(`${out}/THIRD-PARTY-LICENSES.txt`, notices.join(`\n${'-'.repeat(80)}\n\n`));

  const pack = (...args) => execFileSync('npx', ['-y', '@anthropic-ai/mcpb@2.1.2', ...args], { stdio: 'inherit' });
  pack('validate', `${out}/manifest.json`);
  pack('pack', out, 'build/ridnia.mcpb');
}

const command = process.argv[2];
if (command === 'sync') sync();
else if (command === 'mcpb') await mcpb();
else throw new Error('Say sync or mcpb.');
