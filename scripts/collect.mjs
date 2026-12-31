// Copies the finished app and installer from the build folder to release/.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const bundle = 'app/target/release/bundle';
const copy = (from, name) => { const to = path.join('release', name); rmSync(to, { recursive: true, force: true }); cpSync(from, to, { recursive: true, verbatimSymlinks: true }); console.log(to); };
const built = (dir, ext) => { const f = readdirSync(path.join(bundle, dir)).find((n) => n.includes(`_${version}_`) && n.endsWith(ext)); if (!f) throw new Error(`No ${ext} for ${version} in ${dir}`); return path.join(bundle, dir, f); };

mkdirSync('release', { recursive: true });
if (process.platform === 'darwin') {
  copy(path.join(bundle, 'macos', 'Email Template Manager.app'), 'Email Template Manager.app');
  copy(built('dmg', '.dmg'), `Email-Template-Manager-${version}-mac-arm64.dmg`);
} else copy(built('nsis', '.exe'), `Email-Template-Manager-${version}-win-x64.exe`);
