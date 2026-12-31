import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { shell } from 'electron';

const BUNDLE = 'com.microsoft.Outlook';
const run = (cmd: string, args: string[]) => new Promise<{ ok: boolean; out: string }>((done) => execFile(cmd, args, (e, out) => done({ ok: !e, out: String(out) })));

/** macOS names Outlook by its bundle. Windows hands an .eml file to the app that opens mail files. */
export async function openInOutlook(file: string): Promise<'opened' | 'missing'> {
  if (process.env.TM_TEST) return 'opened'; // the automated test reads the file instead
  if (process.platform === 'darwin') return (await run('/usr/bin/open', ['-b', BUNDLE, file])).ok ? 'opened' : 'missing';
  return (await shell.openPath(file)) === '' ? 'opened' : 'missing';
}

export const outlookExtension = process.platform === 'darwin' ? '.emltpl' : '.eml';

export async function clearFolder(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
}
