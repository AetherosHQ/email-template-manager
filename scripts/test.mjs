// Bundles each test file and runs them with Node's own test runner.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { globSync, rmSync } from 'node:fs';
const files = globSync('test/*.test.ts');
rmSync('dist-test', { recursive: true, force: true });
await build({ entryPoints: files, outdir: 'dist-test', bundle: true, platform: 'node', format: 'esm', outExtension: { '.js': '.mjs' }, external: ['electron'], logLevel: 'error' });
process.exit(spawnSync(process.execPath, ['--test', 'dist-test/*.mjs'], { stdio: 'inherit' }).status ?? 1);
