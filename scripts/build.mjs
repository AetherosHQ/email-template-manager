// Builds dist/ui (the window) and the list of third-party licences. Cargo then packs both into the app.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const min = process.argv.includes('--release');
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/ui/brand', { recursive: true });
const out = await build({ entryPoints: { app: 'src/renderer/app.ts' }, outdir: 'dist/ui', bundle: true, metafile: true, logLevel: 'warning', minify: min, sourcemap: min ? false : 'inline', format: 'esm', target: ['safari16', 'chrome110'], loader: { '.svg': 'text', '.png': 'dataurl', '.woff2': 'file', '.woff': 'empty' }, external: ['brand/*'], assetNames: 'fonts/[name]' });
for (const f of ['index.html', 'agent.js']) cpSync(`src/renderer/${f}`, `dist/ui/${f}`);
cpSync('src/renderer/brand', 'dist/ui/brand', { recursive: true });
const h = 'node_modules/hugerte';
for (const p of ['hugerte.min.js', 'models/dom/model.min.js', 'themes/silver/theme.min.js', 'icons/default/icons.min.js', 'skins/ui/oxide/skin.min.css', 'skins/ui/oxide/content.min.css', ...['table', 'lists', 'advlist', 'autolink', 'link'].map((x) => `plugins/${x}/plugin.min.js`)]) cpSync(`${h}/${p}`, `dist/ui/hugerte/${p}`, { recursive: true });

// Licences: the npm packages that end up in the window, and the Rust crates for this system.
const npm = [...new Set(['hugerte', ...Object.keys(out.metafile.inputs).map((f) => /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(f)?.[1]).filter(Boolean)])].sort();
const list = npm.map((name) => { const p = JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')); return { name, version: p.version, licence: p.license, dir: `node_modules/${name}` }; });
const host = execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/host: (\S+)/)[1];
const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--filter-platform', host, '--manifest-path', 'app/Cargo.toml'], { encoding: 'utf8', maxBuffer: 1 << 28 }));
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const used = new Set();
const visit = (id) => { if (used.has(id)) return; used.add(id); for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg); };
visit(meta.resolve.root);
for (const p of meta.packages.filter((p) => used.has(p.id) && p.id !== meta.resolve.root)) list.push({ name: p.name, version: p.version, licence: p.license ?? '', dir: path.dirname(p.manifest_path) });
writeFileSync('dist/ui/licences.json', JSON.stringify(list.map(({ dir, ...l }) => l)));
const texts = new Map();
for (const l of list) {
  const files = existsSync(l.dir) ? readdirSync(l.dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f) && /^[^.]*(\.(txt|md))?$/i.test(f)) : [];
  const text = files.map((f) => readFileSync(path.join(l.dir, f), 'utf8').trim()).join('\n\n') || `Licence: ${l.licence}`;
  texts.set(text, [...(texts.get(text) ?? []), `${l.name} ${l.version} (${l.licence})`]);
}
writeFileSync('dist/THIRD-PARTY-LICENCES.txt', [...texts].map(([text, names]) => `${names.join('\n')}\n${'='.repeat(60)}\n${text}`).join('\n\n\n'));
