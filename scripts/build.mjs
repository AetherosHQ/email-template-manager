// Builds dist/: main process, preload and window.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const min = process.argv.includes('--release');
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/ui/brand', { recursive: true });
const common = { bundle: true, logLevel: 'warning', minify: min, sourcemap: min ? false : 'linked' };
await Promise.all([
  build({ ...common, entryPoints: { main: 'src/main/main.ts', preload: 'src/main/preload.ts' }, outdir: 'dist', platform: 'node', format: 'cjs', outExtension: { '.js': '.cjs' }, external: ['electron'] }),
  build({ ...common, entryPoints: { app: 'src/renderer/app.ts' }, outdir: 'dist/ui', format: 'esm', target: 'chrome140', loader: { '.svg': 'text', '.woff2': 'file', '.woff': 'empty' }, external: ['brand/*'], assetNames: 'fonts/[name]' }),
]);
cpSync('src/renderer/index.html', 'dist/ui/index.html');
cpSync('src/renderer/brand', 'dist/ui/brand', { recursive: true });
const h = 'node_modules/hugerte';
for (const p of ['hugerte.min.js', 'models/dom', 'themes/silver', 'icons/default', 'skins/ui/oxide', ...['table', 'lists', 'advlist', 'autolink', 'link'].map((x) => `plugins/${x}`)]) cpSync(`${h}/${p}`, `dist/ui/hugerte/${p}`, { recursive: true });
const libs = ['electron', 'hugerte', 'lucide-static', '@fontsource-variable/inter', '@fontsource/bebas-neue', '@fontsource-variable/jetbrains-mono'];
writeFileSync('dist/licences.json', JSON.stringify(libs.map((name) => { const p = JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')); return { name, version: p.version, licence: p.license }; })));
const texts = libs.map((name) => { const f = ['LICENSE', 'LICENSE.txt', 'LICENSE.md', 'license.txt', 'license.md'].map((x) => `node_modules/${name}/${x}`).find(existsSync); return `${name}\n${'='.repeat(name.length)}\n${f ? readFileSync(f, 'utf8') : 'See package.json'}`; });
writeFileSync('dist/THIRD-PARTY-LICENCES.txt', texts.join('\n\n'));
