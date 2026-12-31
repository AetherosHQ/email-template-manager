import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell, type MenuItemConstructorOptions } from 'electron';
import { promises as fs, readFileSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Api } from '../shared/api';
import type { Mail } from '../shared/types';
import { fillHtml, fillText, findPlaceholders, report, type FillContext } from '../shared/placeholders';
import { buildMail, parseMail, toDoc } from './mime';
import { EXT, Library, safeName } from './library';
import { check, loadSettings, storeSettings } from './settings';
import { clearFolder, openInOutlook, outlookExtension } from './outlook';

const NAME = 'Email Template Manager';
app.setName(NAME);
if (process.env.TM_USER_DATA) app.setPath('userData', process.env.TM_USER_DATA);
if (!app.requestSingleInstanceLock()) app.quit();

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const settingsFile = path.join(app.getPath('userData'), 'settings.json');
const outbox = path.join(app.getPath('temp'), 'email-template-manager');
let win: BrowserWindow | null = null;
let watcher: FSWatcher | null = null;
let settings: ReturnType<typeof loadSettings>;
let library: Library;
let trashed: { path: string; data: Buffer } | null = null;
let remoteAllowed = false;
const waiting: string[] = [];

const command = (id: string) => win?.webContents.send('command', id);

function watchLibrary() {
  watcher?.close();
  let timer: NodeJS.Timeout | undefined;
  try {
    watcher = watch(library.root, { recursive: true }, (_e, file) => {
      if (file && /\.tmp$/.test(String(file))) return;
      clearTimeout(timer);
      timer = setTimeout(() => win?.webContents.send('changed', ''), 300);
    });
    watcher.on('error', () => watcher?.close());
  } catch { watcher = null; }
}

const context = (answers: Record<string, string> = {}): FillContext => ({ now: new Date(), dateFormat: settings.dateFormat, language: settings.language, values: settings.values, answers });

function fill(mail: Mail, answers: Record<string, string>): Mail {
  const ctx = context(answers);
  return { ...mail, subject: fillText(mail.subject, ctx), to: fillText(mail.to, ctx), cc: fillText(mail.cc, ctx), bcc: fillText(mail.bcc, ctx), html: fillHtml(mail.html, ctx) };
}

async function templatesIn(paths: string[]): Promise<string[]> {
  const { templates } = await library.tree();
  return templates.map((t) => t.path).filter((t) => paths.some((p) => p === '' || t === p || t.startsWith(p + '/')));
}

const api: Api = {
  tree: () => library.tree(),
  search: async (q) => library.search(q),
  open: (p) => library.open(p),
  save: (p, edit, mtime) => library.save(p, edit, mtime),
  create: (folder, name) => library.create(folder, name),
  createFolder: (parent, name) => library.createFolder(parent, name),
  rename: (p, name) => library.rename(p, name),
  duplicate: (p) => library.duplicate(p),
  move: (p, folder) => library.move(p, folder),
  async trash(p) {
    if (!p) throw new Error('The library itself stays');
    const full = library.abs(p);
    const data = (await fs.stat(full)).isFile() ? await fs.readFile(full) : null;
    await shell.trashItem(full);
    trashed = data && { path: p, data };
    return { undo: !!data };
  },
  async undoTrash() {
    if (!trashed) return null;
    const { path: p, data } = trashed;
    trashed = null;
    const full = library.abs(p);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, data, { flag: 'wx' });
    return p;
  },
  async importDialog(folder) {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Import templates', buttonLabel: 'Import',
      // Windows cannot offer files and folders in one dialog. Folders can be dropped on the window there.
      properties: ['openFile', 'multiSelections', ...(process.platform === 'darwin' ? ['openDirectory' as const] : [])],
      filters: [{ name: 'Email templates', extensions: ['emltpl', 'eml'] }],
    });
    return r.canceled ? null : library.importPaths(r.filePaths, folder);
  },
  importPaths: (paths, folder) => library.importPaths(paths, folder),
  async exportItems(paths, filled, answers) {
    const list = await templatesIn(paths);
    const bytes = async (p: string) => (filled ? buildMail(fill(parseMail(await library.readRaw(p)), answers)) : library.readRaw(p));
    if (list.length === 1 && paths[0] === list[0]) {
      const r = await dialog.showSaveDialog(win!, { title: 'Export template', defaultPath: path.join(app.getPath('documents'), path.posix.basename(list[0]!)), filters: [{ name: 'Email template', extensions: ['emltpl'] }] });
      if (r.canceled || !r.filePath) return null;
      await fs.writeFile(r.filePath, await bytes(list[0]!));
      return { count: 1 };
    }
    const r = await dialog.showOpenDialog(win!, { title: 'Export templates to a folder', buttonLabel: 'Export here', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    // A new folder each time, so an export never overwrites files that are already there.
    const base = paths.length === 1 && paths[0] ? path.posix.basename(paths[0]) : 'Outlook templates';
    let out = path.join(r.filePaths[0]!, base);
    for (let i = 2; await fs.stat(out).then(() => true, () => false); i++) out = path.join(r.filePaths[0]!, `${base} ${i}`);
    const from = paths.length === 1 ? paths[0]! : '';
    await fs.mkdir(out, { recursive: true });
    for (const p of list) {
      const to = path.join(out, from ? path.posix.relative(from, p) : p);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.writeFile(to, await bytes(p));
    }
    return { count: list.length };
  },
  async report(paths) {
    const names = new Set<string>();
    for (const p of await templatesIn(paths)) {
      const m = parseMail(await library.readRaw(p));
      for (const n of findPlaceholders(m.subject, m.to, m.cc, m.bcc, m.html)) names.add(n);
    }
    return report([...names], context());
  },
  async preview(p, answers) { return { doc: toDoc(fill(parseMail(await library.readRaw(p)), answers)) }; },
  async openInOutlook(p, answers) {
    const name = safeName(path.posix.basename(p, EXT)) || 'Template';
    const dir = await fs.mkdtemp(path.join(outbox, 'm-'));
    const file = path.join(dir, name + outlookExtension);
    await fs.writeFile(file, buildMail(fill(parseMail(await library.readRaw(p)), answers)));
    return openInOutlook(file);
  },
  async reveal(p) { p ? shell.showItemInFolder(library.abs(p)) : await shell.openPath(library.root); },
  settings: async () => settings,
  async saveSettings(s) {
    settings = check({ ...s, library: settings.library }, settings);
    await storeSettings(settingsFile, settings);
    return settings;
  },
  async chooseLibrary() {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose the library folder', buttonLabel: 'Use this folder', defaultPath: library.root, properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    settings = { ...settings, library: r.filePaths[0]! };
    await storeSettings(settingsFile, settings);
    library = new Library(settings.library);
    watchLibrary();
    return settings;
  },
  using: (name) => library.using(name),
  renameValue: (from, to) => library.renameValue(from, to),
  async allowRemote(allow) { remoteAllowed = allow; },
  menu: (items) => new Promise((done) => {
    let picked: string | null = null;
    Menu.buildFromTemplate(items.map((i) => (i.separator ? { type: 'separator' } : { label: i.label, enabled: !i.disabled, click: () => { picked = i.id; } })))
      .popup({ window: win!, callback: () => setImmediate(() => done(picked)) });
  }),
  async confirm(message, detail, action) {
    const r = await dialog.showMessageBox(win!, { type: 'warning', message, detail, buttons: [action, 'Cancel'], defaultId: 1, cancelId: 1 });
    return r.response === 0;
  },
  async about() {
    return { version: app.getVersion(), licences: JSON.parse(readFileSync(path.join(__dirname, 'licences.json'), 'utf8')) };
  },
  async link(url) { if (/^(https?:|mailto:)/i.test(url)) await shell.openExternal(url); },
};

function buildMenu() {
  const mac = process.platform === 'darwin';
  const item = (label: string, id: string, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => command(id) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: NAME, submenu: [item(`About ${NAME}`, 'about'), { type: 'separator' }, item('Settings…', 'settings', 'Cmd+,'), { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] } as MenuItemConstructorOptions] : []),
    { label: 'File', submenu: [
      item('New template', 'new', 'CmdOrCtrl+N'), item('New folder', 'new-folder', 'CmdOrCtrl+Shift+N'), item('Save', 'save', 'CmdOrCtrl+S'), { type: 'separator' },
      item('Import…', 'import', 'CmdOrCtrl+Shift+I'), item('Export…', 'export', 'CmdOrCtrl+Shift+E'), { type: 'separator' },
      item('Preview', 'preview', 'CmdOrCtrl+P'), item('Open in Outlook', 'outlook', 'CmdOrCtrl+Return'), { type: 'separator' },
      ...(mac ? [{ role: 'close' } as MenuItemConstructorOptions] : [item('Settings…', 'settings', 'Ctrl+,'), { role: 'quit' } as MenuItemConstructorOptions]),
    ] },
    { label: 'Edit', submenu: [item('Undo', 'undo', 'CmdOrCtrl+Z'), item('Redo', 'redo', mac ? 'Shift+Cmd+Z' : 'Ctrl+Y'), { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' }, { type: 'separator' }, item('Search templates', 'search', 'CmdOrCtrl+F')] },
    { label: 'Insert', submenu: [item('Placeholder…', 'placeholder', 'CmdOrCtrl+Shift+P'), item('Image…', 'image'), item('Link…', 'link', 'CmdOrCtrl+K'), item('Table…', 'table')] },
    { label: 'View', submenu: [item('Placeholder values', 'values'), item('HTML source', 'source', 'CmdOrCtrl+Alt+U'), { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' } as MenuItemConstructorOptions])] },
    { role: 'windowMenu' },
    ...(mac ? [] : [{ label: 'Help', submenu: [item(`About ${NAME}`, 'about')] } as MenuItemConstructorOptions]),
  ]));
}

async function importWaiting() {
  if (!win || !waiting.length) return;
  const { added } = await library.importPaths(waiting.splice(0), '');
  if (added[0]) command(`imported:${added[0]}`);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 980, minHeight: 600, title: NAME, backgroundColor: '#060609', show: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default', trafficLightPosition: { x: 18, y: 22 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true },
  });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  let closing = false;
  // Give the window a moment to write the last edits.
  win.on('close', (e) => {
    if (closing || !win) return;
    e.preventDefault();
    closing = true;
    const w = win;
    void Promise.race([w.webContents.executeJavaScript('window.flushEdits?.()'), new Promise((r) => setTimeout(r, 4000))]).catch(() => {}).finally(() => w.destroy());
  });
  win.on('closed', () => { win = null; });
  void win.loadURL('app://local/index.html');
}

app.on('second-instance', (_e, argv) => { win?.show(); waiting.push(...argv.filter((a) => /\.(emltpl|eml)$/i.test(a))); void importWaiting(); });
app.on('open-file', (e, file) => { e.preventDefault(); waiting.push(file); void importWaiting(); });
app.on('window-all-closed', () => app.quit());

void app.whenReady().then(async () => {
  settings = loadSettings(settingsFile, process.env.TM_LIBRARY ?? path.join(app.getPath('documents'), 'Outlook Templates'), app.getLocale());
  library = new Library(settings.library);
  await library.tree();
  await clearFolder(outbox);
  waiting.push(...process.argv.slice(1).filter((a) => /\.(emltpl|eml)$/i.test(a)));

  const ui = path.join(__dirname, 'ui');
  protocol.handle('app', (req) => {
    const file = path.resolve(ui, '.' + decodeURIComponent(new URL(req.url).pathname));
    return file.startsWith(ui + path.sep) ? net.fetch(pathToFileURL(file).toString()) : new Response('', { status: 404 });
  });
  // The app works offline. Pictures hosted on the web load only after the person allows them for the open template.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, done) => done({ cancel: !(remoteAllowed && d.resourceType === 'image') }));
  session.defaultSession.setPermissionRequestHandler((_w, p, done) => done((p as string) === 'local-fonts'));
  session.defaultSession.setPermissionCheckHandler((_w, p) => (p as string) === 'local-fonts');

  ipcMain.handle('api', (e, method: keyof Api, ...args: unknown[]) => {
    if (e.sender !== win?.webContents || e.senderFrame !== win.webContents.mainFrame || !Object.hasOwn(api, method)) throw new Error('Not allowed');
    return (api[method] as (...a: unknown[]) => unknown)(...args);
  });
  buildMenu();
  createWindow();
  watchLibrary();
  win!.webContents.once('did-finish-load', () => setTimeout(() => void importWaiting(), 800));
});
