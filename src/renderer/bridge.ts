import type { Api, Contents } from '../shared/api';
import type { Fields, LibraryTree, Preset, Settings } from '../shared/types';
import { fillHtml, fillText, findPlaceholders, renameIn, report, type FillContext } from '../shared/placeholders';
import { readSettings } from '../shared/settings';

const native = <T>(method: string, ...args: unknown[]): Promise<T> => (window as any).__TAURI_INTERNALS__.invoke('api', { method, args });
export const mac = /Mac/.test(navigator.platform);

let settings: Settings;
const keep = (raw: Partial<Settings> | null) => (raw ? (settings = readSettings(raw, navigator.language)) : null);
const read = (paths: string[]) => native<Contents>('read', paths);
const texts = (f: Fields) => [f.subject, f.to, f.cc, f.bcc, f.html];
const context = (answers: Record<string, string> = {}): FillContext => ({ now: new Date(), dateFormat: settings.dateFormat, language: settings.language, values: settings.values, answers });
function fill(f: Fields, answers: Record<string, string>): Fields {
  const ctx = context(answers);
  return { subject: fillText(f.subject, ctx), to: fillText(f.to, ctx), cc: fillText(f.cc, ctx), bcc: fillText(f.bcc, ctx), html: fillHtml(f.html, ctx) };
}
const filled = async (path: string, answers: Record<string, string>) => fill((await read([path]))[0]![1], answers);
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const uses = (f: Fields, name: string) => findPlaceholders(...texts(f)).some((p) => renameIn(`{{${p}}}`, name, '\u0001') !== `{{${p}}}`);
const usedIn = async (name: string) => (await read([''])).filter(([, f]) => uses(f, name));

export const api: Api = {
  tree: async () => { const t = await native<LibraryTree>('tree'); t.folders.sort(byName); t.templates.sort((a, b) => byName(a.name, b.name)); return t; },
  search: (q) => native('search', q),
  open: (p) => native('open', p),
  save: (p, edit, mtime) => native('save', p, edit, mtime),
  openDialog: () => native('openDialog'),
  fileOf: (p) => native('fileOf', p),
  saveToFile: (p, replace) => native('saveToFile', p, replace),
  closeOpened: (p) => native('closeOpened', p),
  create: (folder, name) => native('create', folder, name),
  presets: async () => (await native<Preset[]>('presets')).sort((a, b) => byName(a.name, b.name)),
  addPreset: (p) => native('addPreset', p),
  removePreset: (p) => native('removePreset', p),
  createFromPreset: (preset, folder, name) => native('createFromPreset', preset, folder, name),
  createFolder: (parent, name) => native('createFolder', parent, name),
  rename: (p, name) => native('rename', p, name),
  duplicate: (p) => native('duplicate', p),
  move: (p, folder) => native('move', p, folder),
  trash: (p) => native('trash', p),
  undoTrash: () => native('undoTrash'),
  importDialog: (folder) => native('importDialog', folder),
  importData: (files, folder) => native('importData', files, folder),
  exportItems: async (paths, fillIn, answers, format) => native('exportItems', paths, fillIn ? Object.fromEntries((await read(paths)).map(([p, f]) => [p, fill(f, answers)])) : null, format),
  report: async (paths) => report([...new Set((await read(paths)).flatMap(([, f]) => findPlaceholders(...texts(f))))], context()),
  preview: async (p, answers) => native('preview', p, await filled(p, answers)),
  openInOutlook: async (p, answers) => native('openInOutlook', p, await filled(p, answers)),
  reveal: (p) => native('reveal', p),
  settings: async () => keep(await native('settings'))!,
  saveSettings: async (s) => keep(await native('saveSettings', readSettings(s, navigator.language)))!,
  chooseLibrary: async () => keep(await native('chooseLibrary')),
  using: async (name) => (await usedIn(name)).map(([p]) => p),
  renameValue: async (from, to) => {
    const hits = await usedIn(from);
    for (const [p, f] of hits) await native('setFields', p, Object.fromEntries(Object.entries(f).map(([k, v]) => [k, renameIn(v, from, to)])));
    if (hits.length) window.dispatchEvent(new CustomEvent('native', { detail: ['changed', ''] }));
    return hits.length;
  },
  saveImage: (name, data) => native('saveImage', name, data),
  copyImage: (png) => native('copyImage', png),
  link: (url) => native('link', url),
  fonts: () => native('fonts'),
  allowRemote: (allow) => native('allowRemote', allow),
  about: async () => ({ version: await native<string>('version'), licences: await fetch('licences.json').then((r) => r.json()) }),
  ready: () => native('ready'),
  title: (name) => native('title', name),
  close: () => native('close'),
};

/** Messages from the desktop side: a menu command, a change in the library folder, or the window closing. */
export const onNative = (fn: (event: 'command' | 'changed' | 'closing', arg: string) => void) => window.addEventListener('native', (e) => { const [event, arg] = (e as CustomEvent).detail; fn(event, arg); });
