import { gallery, type Start } from './gallery';
import './style.css';
import type { ExportFormat } from '../shared/api';
import type { LibraryTree, OpenFile, Settings, TemplateDoc, TemplateInfo } from '../shared/types';
import { PLACEHOLDER } from '../shared/placeholders';
import { api, mac, onNative } from './bridge';
import { applyCode, codeFocused, codeOpen, codePane, codeSearch, codeUndo, refreshCode, toggleCode } from './code';
import { askSave, button, confirm, contextMenu, dropped, fail, h, icon, iconButton, prompt, sheet, toast } from './dom';
import { change, changedBody, currentBody, ed, hasRemoteImages, insertPlaceholder, markSaved, setDoc, startEditor } from './editor';
import { startComponents } from './components/panel';
import { drawFrames, inspector, openComponents, openInspector, refreshInspector, watchMouse } from './inspector';
import { buildToolbar, confirmSvg, insertImage, linkDialog, openMenu, refreshToolbar } from './toolbar';
import { askValues, placeholderMenu, previewSheet, settingsSheet, valuesSheet } from './values';
import { shrink } from './images';
import { S } from './strings';

let settings: Settings;
let tree: LibraryTree = { root: '', folders: [], templates: [], opened: [] };
let folder: string | null = null; // null shows every template
let query = '';
let matches: Set<string> | null = null;
let current: { path: string; mtime: number; doc: TemplateDoc } | null = null;
let selected = new Set<string>();
let dirtyFields = false;
let dirty = false;
let timer = 0;
let remote = false; // pictures from the web are shown for the open template
let queue: Promise<unknown> = Promise.resolve();

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const titleOf = (p: string) => base(p).replace(/\.emltpl$/i, '');
const inside = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`);

/* ── Layout ── */
const folderList = h('nav', { class: 'folders', 'aria-label': S.folders });
const list = h('div', { class: 'list-items', role: 'listbox', 'aria-label': S.allTemplates, 'aria-multiselectable': 'true' });
const searchBox = h('input', { class: 'input', type: 'search', placeholder: S.search, 'aria-label': S.search });
const status = h('span', { class: 'status' });
const title = h('button', { type: 'button', class: 'doc-title', 'data-tip': S.rename, onclick: () => current && !isFile(current.path) && void rename(current.path) });
const fields: Record<'to' | 'cc' | 'bcc' | 'subject', HTMLInputElement> = { to: addr('to'), cc: addr('cc'), bcc: addr('bcc'), subject: addr('subject') };
const copies = h('div', { class: 'copies', hidden: true });
const moreCopies = h('button', { type: 'button', class: 'mini', onclick: () => { copies.hidden = false; moreCopies.hidden = true; fields.cc.focus(); } }, `${S.cc} ${S.bcc}`);
const notices = h('div', { class: 'notices' });
const files = h('div', { class: 'files' });
const target = h('textarea', { 'aria-label': S.text });
let lastField: HTMLInputElement | null = null;

function addr(name: 'to' | 'cc' | 'bcc' | 'subject'): HTMLInputElement {
  const input = h('input', { type: 'text', 'aria-label': S[name], spellcheck: name === 'subject' ? 'true' : 'false' });
  input.addEventListener('input', () => { dirtyFields = true; paint(input); touch(); });
  input.addEventListener('focus', () => { lastField = input; });
  input.addEventListener('scroll', () => paint(input));
  return input;
}
/** Colour the placeholders behind a one-line field. */
function paint(input: HTMLInputElement): void {
  const back = input.previousElementSibling as HTMLElement | null;
  if (!back) return;
  const out: Node[] = [];
  let last = 0;
  for (const m of input.value.matchAll(PLACEHOLDER)) {
    out.push(document.createTextNode(input.value.slice(last, m.index)), h('mark', {}, m[0]));
    last = m.index + m[0].length;
  }
  out.push(document.createTextNode(input.value.slice(last)));
  back.replaceChildren(...out);
  back.scrollLeft = input.scrollLeft;
}
const line = (label: string, input: HTMLInputElement, extra?: HTMLElement) => h('div', { class: 'line-field' }, h('label', { onclick: () => input.focus() }, label), h('div', { class: 'overlay' }, h('div', { class: 'back', 'aria-hidden': 'true' }), input), extra);

function viewButton(code: boolean): HTMLButtonElement { return h('button', { type: 'button', 'data-active': String(!code), 'data-view': code ? 'code' : 'design', onclick: () => setView(code) }, code ? S.viewCode : S.viewDesign); }
/** Design, or the HTML beside a live view of the message. */
function setView(code: boolean): void {
  if (!current && code) return;
  document.querySelector('main')!.classList.toggle('coding', code);
  work.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => { b.dataset.active = String((b.dataset.view === 'code') === code); });
  toggleCode(code);
}

const toolbar = buildToolbar(() => settings, (c) => { settings = { ...settings, colours: c }; void saveSettings(settings); }, (a) => showPlaceholders(a), openInspector, openComponents);
const saveButton = button(S.saveToFile, () => void save(), { icon: 'save', kind: 'ghost', tip: S.chooseFile });
saveButton.addEventListener('mouseenter', () => { if (current) void api.fileOf(current.path).then((f) => { saveButton.dataset.tip = f ? S.saveTo(f) : S.chooseFile; }); });
const duplicateButton = button(S.duplicate, () => current && void duplicate(current.path), { icon: 'copy', kind: 'ghost' });
const deleteButton = button(S.delete, () => current && void trash([current.path]), { icon: 'trash', kind: 'ghost' });
const closeButton = button(S.close, () => current && void closeFile(current.path), { icon: 'x', kind: 'ghost' });
const work = h('section', { class: 'work', hidden: true },
  h('div', { class: 'doc-head' }, title, status, h('div', { class: 'seg views', role: 'group', 'aria-label': S.view }, viewButton(false), viewButton(true)), h('div', { class: 'doc-actions' },
    saveButton, duplicateButton, deleteButton, closeButton), iconButton('more', S.more, (e) => void templateMenu(current ? [current.path] : [], e))),
  h('div', { class: 'fields' }, line(S.to, fields.to, moreCopies), copies, line(S.subject, fields.subject)),
  toolbar, notices, h('div', { class: 'desk' }, h('div', { class: 'panes' }, codePane, h('div', { class: 'canvas' }, target)), inspector), files);
copies.append(line(S.cc, fields.cc), line(S.bcc, fields.bcc));
const empty = h('section', { class: 'blank' }, h('div', { class: 'mark big' }), h('p', {}, S.pick), button(S.newTemplate, () => void create(), { icon: 'plus' }));
const openButton = button(S.open, () => void openOutlook(), { kind: 'primary', icon: 'send' });
const previewButton = button(S.preview, () => void preview(), { icon: 'eye' });

document.body.append(
  h('header', { class: `top ${mac ? 'darwin' : ''}`, 'data-tauri-drag-region': 'true' },
    h('button', { type: 'button', class: 'brand', 'aria-label': S.about, onclick: () => void about() }, h('span', { class: 'mark' }), h('span', { class: 'word' }, S.app)),
    h('div', { class: 'actions', 'data-tauri-drag-region': 'true' }, button(S.newTemplate, () => void create(), { icon: 'plus' }), button(S.openFile, () => void openDialog(), { icon: 'folderOpen' }), button(S.import, () => void importDialog(), { icon: 'download' }), button(S.export, () => void exportSheet(), { icon: 'upload' })),
    h('div', { class: 'actions right' }, previewButton, openButton)),
  h('main', {},
    h('aside', { class: 'side' }, h('div', { class: 'side-head' }, h('span', { class: 'cap' }, S.folders), iconButton('folderPlus', S.newFolder, () => void createFolder(folder ?? ''))), folderList,
      h('div', { class: 'side-foot' }, button(S.values, () => showValues(), { icon: 'braces', kind: 'ghost', tip: S.values }), button(S.settings, () => showSettings(), { icon: 'settings', kind: 'ghost', tip: S.settings }))),
    h('section', { class: 'middle' }, h('div', { class: 'search' }, icon('search'), searchBox), list),
    empty, work));

/* ── Library ── */
const shown = (): TemplateInfo[] => tree.templates.filter((t) => (matches ? matches.has(t.path) : folder === null || t.folder === folder));

let titled = '';
function draw(): void {
  const row = (path: string | null, name: string, depth: number, n: number) => {
    const el = h('button', { type: 'button', class: 'folder', 'data-tip': name, 'aria-label': name, style: `padding-left:${14 + depth * 16}px`, 'data-active': String(!matches && folder === path), draggable: path ? 'true' : undefined,
      onclick: () => { folder = path; clearSearch(); draw(); }, ondblclick: () => path && void rename(path), oncontextmenu: (e: MouseEvent) => { e.preventDefault(); void folderMenu(path ?? '', e); },
      ondragstart: (e: DragEvent) => e.dataTransfer?.setData('application/x-library', JSON.stringify([path])) }, icon(path === null ? 'inbox' : 'folder'), h('span', {}, name), h('small', {}, String(n)));
    dropZone(el, path ?? '');
    return el;
  };
  const active = document.activeElement;
  const had = folderList.contains(active) ? 'folder' : list.contains(active) ? 'list' : '';
  folderList.replaceChildren(row(null, S.allTemplates, 0, tree.templates.length), ...tree.folders.map((f) => row(f, base(f), f.split('/').length - 1, tree.templates.filter((t) => inside(t.path, f)).length)));
  const items = shown();
  selected = new Set([...selected].filter((p) => items.some((t) => t.path === p)));
  list.replaceChildren(...(tree.opened.length ? [h('div', { class: 'cap list-cap' }, S.openFiles), ...tree.opened.map(fileItem), h('div', { class: 'cap list-cap' }, S.addedFiles)] : []), ...(items.length ? items.map(item) : [h('p', { class: 'note' }, matches ? S.noResults : S.noTemplates)]));
  if (had === 'folder') folderList.querySelector<HTMLElement>('[data-active="true"]')?.focus();
  if (had === 'list') list.querySelector<HTMLElement>('[data-active="true"]')?.focus();
  const has = !!current;
  work.hidden = !has;
  empty.hidden = has;
  openButton.disabled = previewButton.disabled = !has;
  const file = !!current && isFile(current.path);
  duplicateButton.hidden = deleteButton.hidden = file;
  closeButton.hidden = !file;
  title.dataset.tip = file ? opened(current!.path)?.file ?? '' : S.rename;
  const name = current ? titleOf(current.path) : '';
  title.textContent = name;
  if (name !== titled) { titled = name; void api.title(name).catch(() => {}); }
}

function item(t: TemplateInfo): HTMLElement {
  return h('button', { type: 'button', class: 'item', role: 'option', 'aria-selected': String(selected.has(t.path)), 'data-active': String(current?.path === t.path), draggable: 'true',
    onclick: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey) {
        if (!selected.size && current && shown().some((x) => x.path === current!.path)) selected.add(current.path);
        selected.has(t.path) ? selected.delete(t.path) : selected.add(t.path);
        draw();
      } else { selected.clear(); void open(t.path); }
    },
    oncontextmenu: (e: MouseEvent) => { e.preventDefault(); void templateMenu(selected.has(t.path) ? [...selected] : [t.path], e); },
    onkeydown: (e: KeyboardEvent) => {
      const el = e.currentTarget as HTMLElement;
      if (e.key === 'ArrowDown') { e.preventDefault(); (el.nextElementSibling as HTMLElement | null)?.focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (el.previousElementSibling as HTMLElement | null)?.focus(); }
      if (e.key === 'Delete' || (e.key === 'Backspace' && e.metaKey)) { e.preventDefault(); void trash(selected.has(t.path) ? [...selected] : [t.path]); }
    },
    ondragstart: (e: DragEvent) => e.dataTransfer?.setData('application/x-library', JSON.stringify(selected.has(t.path) ? [...selected] : [t.path])) },
    h('b', {}, t.name), h('span', {}, t.subject || S.noSubject), h('small', {}, `${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(t.mtime)}${matches || folder === null ? (t.folder ? ` · ${t.folder}` : '') : ''}`));
}

function dropZone(el: HTMLElement, to: string): void {
  el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.some((t) => t === 'application/x-library' || t === 'Files')) { e.preventDefault(); el.classList.add('drop'); } });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('drop');
    const own = e.dataTransfer?.getData('application/x-library');
    if (own) void move(JSON.parse(own) as string[], to);
    else void importFiles(dropped(e.dataTransfer), to);
  });
}

async function refresh(): Promise<void> {
  tree = await api.tree();
  if (folder && !tree.folders.includes(folder)) folder = null;
  if (query) matches = new Set(await api.search(query));
  draw();
}

/** Follow the library when files change outside the app. */
async function outsideChange(): Promise<void> {
  await flush();
  await refresh();
  if (!current || isFile(current.path)) return;
  const now = tree.templates.find((t) => t.path === current!.path);
  if (!now) { current = null; setView(false); draw(); } else if (now.mtime !== current.mtime && !dirty) await open(current.path, true);
}

function clearSearch(): void { query = searchBox.value = ''; matches = null; }

/* ── Files opened from elsewhere: the person works on the file itself, and it changes only with Save ── */
const isFile = (p: string) => p.startsWith('/');
const opened = (p: string) => tree.opened.find((o) => o.path === p);
async function received(path: string): Promise<void> {
  document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((d) => d.close());
  clearSearch();
  if (!isFile(path)) folder = null;
  await refresh();
  await open(path);
  list.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
}
const openDialog = () => api.openDialog().then((l) => (l.length ? received(l.at(-1)!) : undefined)).catch(fail);
/** Write a template to its file, or to a new one. False when nothing was written. */
async function saveFile(path: string): Promise<boolean> {
  let r = await api.saveToFile(path, false);
  if (r?.changed) {
    if (!await confirm(S.changedOnDisk(fileName(r.file)), S.changedOnDiskDetail, S.replaceFile)) return false;
    r = await api.saveToFile(path, true);
  }
  if (!r || r.changed) return false;
  if (current?.path === path) current.path = r.path;
  await refresh();
  if (current?.path === r.path) showStatus(dirty ? 'unsaved' : 'saved');
  toast(S.fileSaved(fileName(r.file)));
  return true;
}
const fileName = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
async function closeFile(path: string): Promise<void> {
  try {
    await flush();
    if (opened(path)?.unsaved) {
      const answer = await askSave(S.saveFirst(base(path)), S.saveFirstDetail);
      if (!answer || (answer === 'save' && !await saveFile(path))) return;
    }
    const open = !!current && isFile(current.path) && current.path.split('/')[1] === path.split('/')[1];
    await api.closeOpened(path);
    if (open) { current = null; setView(false); }
    await refresh();
  } catch (e) { fail(e); await refresh(); }
}
function fileItem(o: OpenFile): HTMLElement {
  return h('div', { class: 'opened' }, h('button', { type: 'button', class: 'item', role: 'option', title: o.file, 'aria-selected': 'false', 'data-active': String(current?.path === o.path), 'data-unsaved': String(o.unsaved),
    onclick: () => { selected.clear(); void open(o.path); }, oncontextmenu: (e: MouseEvent) => { e.preventDefault(); void templateMenu([o.path], e); } },
    h('b', {}, o.name), h('span', {}, o.subject || S.noSubject), h('small', {}, S.inFolder(fileName(o.file.slice(0, -fileName(o.file).length - 1))))), iconButton('x', S.close, () => void closeFile(o.path)));
}

async function open(path: string, force = false): Promise<void> {
  if (!force && current?.path === path) return;
  await flush();
  if (remote && current && current.path !== path) return restart(path, false);
  try {
    const { doc, mtime } = await api.open(path);
    current = { path, mtime, doc };
    work.hidden = false;
    empty.hidden = true;
    for (const k of ['to', 'cc', 'bcc', 'subject'] as const) { fields[k].value = doc[k]; paint(fields[k]); }
    copies.hidden = !(doc.cc || doc.bcc);
    moreCopies.hidden = !copies.hidden;
    lastField = null;
    setDoc(doc, settings.font, settings.fontSize);
    window.clearTimeout(timer);
    dirty = dirtyFields = false;
    showStatus(opened(path)?.unsaved ? 'draft' : '');
    files.replaceChildren(...doc.attachments.map((a) => h('span', { class: 'file' }, icon('clip'), a.filename)));
    notices.replaceChildren();
    if (!remote && hasRemoteImages()) notice(S.remote, S.remoteShow, () => void restart(path, true).catch(fail));
    refreshCode(true);
    sizeNotice((tree.templates.find((t) => t.path === path) ?? opened(path))?.size ?? 0);
    draw();
    refreshToolbar();
  } catch (e) { fail(e); }
}

/** The window's rules are set when it loads, so a change to web pictures loads it again on the same template. */
async function restart(path: string, allow: boolean): Promise<void> {
  await flush();
  await api.allowRemote(allow);
  sessionStorage.setItem('restart', JSON.stringify({ path, remote: allow, folder, code: codeOpen() }));
  location.reload();
}

function notice(text: string, action: string, run: (el: HTMLElement) => void, id = ''): void {
  if (id) notices.querySelector(`[data-id="${id}"]`)?.remove();
  const el = h('div', { class: 'notice', 'data-id': id }, h('span', {}, text), button(action, () => run(el)));
  notices.append(el);
}
function sizeNotice(size: number): void {
  notices.querySelector('[data-id="size"]')?.remove();
  if (size > 5 * 1024 * 1024) notice(S.big((size / 1024 / 1024).toFixed(1)), S.reduce, () => void reduceImages(), 'size');
}
async function reduceImages(): Promise<void> {
  const jobs: [HTMLImageElement, string][] = [];
  for (const i of ed.getBody().querySelectorAll('img') as NodeListOf<HTMLImageElement>) {
    try {
      const data = i.src.startsWith('blob:') ? await fetch(i.src).then((r) => r.blob()).then((b) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(b); })) : i.src;
      const s = await shrink(data, i.offsetWidth);
      if (s) jobs.push([i, s]);
    } catch { /* an image that cannot be read stays as it is */ }
  }
  if (!jobs.length) { toast(S.notReduced); return; }
  change(() => jobs.forEach(([i, src]) => { const w = i.offsetWidth; const hgt = i.offsetHeight; ed.dom.setAttribs(i, { src, 'data-mce-src': src, width: String(w), height: String(hgt) }); }));
  touch();
  await flush();
  toast(S.reduced);
}

/* ── Saving ── */
function showStatus(state: '' | 'unsaved' | 'saved' | 'draft'): void { status.dataset.state = state; status.textContent = state ? S[state] : ''; }
function touch(): void {
  if (!current) return;
  dirty = true;
  showStatus('unsaved');
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), 900);
}

/** Write pending edits. Calls run one after another, so a save never overtakes another. */
function flush(): Promise<void> {
  applyCode();
  window.clearTimeout(timer);
  const job = queue.then(async () => {
    if (!current || !dirty) return;
    const at = current;
    const body = changedBody();
    dirty = false;
    if (body === null && !dirtyFields) { showStatus(opened(at.path)?.unsaved ? 'draft' : ''); return; }
    const values = Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.value])) as Record<'to' | 'cc' | 'bcc' | 'subject', string>;
    dirtyFields = false;
    try {
      const r = await api.save(at.path, { ...values, body: body ?? currentBody() }, at.mtime);
      at.mtime = r.mtime;
      if (r.path !== at.path) { at.path = r.path; toast(S.copyMade); }
      if (!dirty) { markSaved(); showStatus(isFile(at.path) ? 'draft' : 'saved'); }
      sizeNotice(r.size);
      const o = opened(r.path);
      if (o) { Object.assign(o, { subject: values.subject, size: r.size, unsaved: true }); draw(); return; }
      const t = tree.templates.find((x) => x.path === r.path);
      if (t) { Object.assign(t, { subject: values.subject, mtime: r.mtime, size: r.size }); draw(); } else await refresh();
    } catch (e) { dirty = dirtyFields = true; showStatus('unsaved'); fail(e); }
  });
  queue = job.catch(() => {});
  return job;
}
window.flushEdits = flush;
/** Every edit is kept in the app by itself. This writes the template to its file on the computer. */
async function save(): Promise<void> {
  if (!current) return;
  try { await flush(); if (!dirty) await saveFile(current.path); } catch (e) { fail(e); }
}

/* ── Actions ── */
async function create(): Promise<void> {
  let start: Start | null = null;
  try {
    await flush();
    start = await gallery({ current: current && { path: current.path, name: titleOf(current.path) }, hidden: () => settings.hiddenExamples, hide: async (names) => { settings = await api.saveSettings({ ...settings, hiddenExamples: names }); } });
  } catch (e) { fail(e); }
  if (!start) return;
  try {
    const p = start.preset ? await api.createFromPreset(start.preset, folder ?? '', start.name) : await api.create(folder ?? '', start.name);
    if (start.example) {
      const { doc, mtime } = await api.open(p);
      await api.save(p, { to: doc.to, cc: doc.cc, bcc: doc.bcc, subject: start.example.subject, body: start.example.body }, mtime);
    }
    clearSearch();
    await refresh();
    await open(p);
    fields.subject.focus();
  } catch (e) { fail(e); }
}
async function createFolder(parent: string): Promise<void> {
  const name = await prompt(S.newFolder, S.newFolder, S.newFolder);
  if (!name) return;
  try { folder = await api.createFolder(parent, name); clearSearch(); await refresh(); } catch (e) { fail(e); }
}
/** Keep the open template and folder in step with a move or a rename. */
function follow(from: string, to: string): void {
  if (current && inside(current.path, from)) current.path = to + current.path.slice(from.length);
  if (folder && inside(folder, from)) folder = to + folder.slice(from.length);
}
async function rename(path: string): Promise<void> {
  const name = await prompt(S.rename, titleOf(path), S.rename);
  if (!name) return;
  try { await flush(); follow(path, await api.rename(path, name)); await refresh(); toast(S.renamed); } catch (e) { fail(e); }
}
async function duplicate(path: string): Promise<void> {
  try { await flush(); const p = await api.duplicate(path); await refresh(); await open(p); } catch (e) { fail(e); }
}
async function move(paths: string[], to: string): Promise<void> {
  try {
    await flush();
    for (const p of paths) if (p && dirOf(p) !== to && !inside(to, p)) follow(p, await api.move(p, to));
    selected.clear();
    await refresh();
    toast(S.moved);
  } catch (e) { fail(e); await refresh(); }
}
async function trash(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const isFolder = paths.length === 1 && tree.folders.includes(paths[0]!);
  const n = isFolder ? tree.templates.filter((t) => inside(t.path, paths[0]!)).length : paths.length;
  if (isFolder && n && !await confirm(S.deleteFolder(base(paths[0]!)), S.deleteFolderDetail(n), S.trash)) return;
  if (!isFolder && n > 1 && !await confirm(S.deleteMany(n), '', S.trash)) return;
  try {
    await flush();
    let undo = false;
    for (const p of paths) {
      undo = (await api.trash(p)).undo;
      if (current && inside(current.path, p)) { current = null; setView(false); }
      if (folder && inside(folder, p)) folder = dirOf(p) || null;
    }
    await refresh();
    toast(paths.length === 1 ? S.deleted(titleOf(paths[0]!)) : S.trash, undo && paths.length === 1 ? { label: S.undo, run: () => void api.undoTrash().then(async (p) => { await refresh(); if (p) await open(p); }).catch(fail) } : undefined);
  } catch (e) { fail(e); await refresh(); }
}
async function afterImport(r: { added: string[]; skipped: string[] } | null): Promise<void> {
  if (!r) return;
  clearSearch();
  await refresh();
  toast(S.imported(r.added.length, r.skipped.length));
  if (r.added[0]) { folder = dirOf(r.added[0]) || null; await open(r.added[0]); }
}
const importDialog = () => api.importDialog(folder ?? '').then(afterImport).catch(fail);
const importFiles = (list2: Promise<[string, string][]>, to = folder ?? '') => list2.then((l) => (l.length ? api.importData(l, to).then(afterImport) : undefined)).catch(fail);

async function ask(paths: string[], action: string): Promise<Record<string, string> | null> {
  const r = await api.report(paths);
  return askValues([...r.ask.map((v) => ({ name: v.name, value: v.value })), ...r.missing.map((name) => ({ name, value: '' }))], action);
}

function exportSheet(paths?: string[]): void {
  const list2 = paths ?? (selected.size ? [...selected] : current && (isFile(current.path) || shown().some((t) => t.path === current!.path)) ? [current.path] : [folder ?? '']);
  const chosen = [...tree.templates.filter((t) => list2.some((p) => p === '' || inside(t.path, p))), ...tree.opened.filter((o) => list2.includes(o.path))];
  const n = chosen.length;
  if (!n) { toast(S.nothingToExport); return; }
  let format: ExportFormat = 'emltpl';
  const go = async (filled: boolean) => {
    el.close();
    try {
      await flush();
      const answers = filled ? await ask(list2, S.export) : {};
      if (!answers) return;
      const r = await api.exportItems(list2, filled, answers, format);
      if (r) toast(S.exported(r.count));
    } catch (e) { fail(e); }
  };
  const choice = (text: string, hint: string, filled: boolean) => h('button', { type: 'button', class: 'choice', onclick: () => void go(filled) }, h('b', {}, text), h('span', {}, hint));
  const about = h('small', {});
  const formats = h('div', { class: 'seg', role: 'group', 'aria-label': S.fileFormat }, ...(['emltpl', 'oft', 'eml'] as const).map((f) => h('button', { type: 'button', 'data-format': f, onclick: () => choose(f) }, `.${f}`)));
  const choose = (f: ExportFormat) => { format = f; about.textContent = S.formats[f]; formats.querySelectorAll<HTMLElement>('button').forEach((b) => { b.dataset.active = String(b.dataset.format === f); b.setAttribute('aria-pressed', b.dataset.active); }); };
  choose(format);
  const el = sheet(S.exportTitle, [h('p', { class: 'lead' }, n === 1 ? titleOf(chosen[0]!.path) : `${n} ${S.allTemplates.toLowerCase().replace('all ', '')}`), h('div', { class: 'field' }, h('div', { class: 'label' }, S.fileFormat), formats, about), choice(S.exportKeep, S.exportKeepHint, false), choice(S.exportFill, S.exportFillHint, true)], []);
}

async function openOutlook(): Promise<void> {
  if (!current) return;
  try {
    await flush();
    const answers = await ask([current.path], S.open);
    if (!answers) return;
    if (await api.openInOutlook(current.path, answers) === 'opened') toast(S.opened);
    else sheet(S.noOutlook, [h('p', { class: 'lead' }, S.noOutlookDetail)], [button(S.export, () => { document.querySelector('dialog')?.close(); exportSheet([current!.path]); }, { kind: 'primary' })]);
  } catch (e) { fail(e); }
}
async function preview(): Promise<void> {
  if (!current) return;
  try { await flush(); previewSheet(await api.preview(current.path, {}), () => void openOutlook()); } catch (e) { fail(e); }
}

async function templateMenu(paths: string[], e: MouseEvent): Promise<void> {
  if (!paths.length) return;
  const one = paths.length === 1;
  const file = isFile(paths[0]!);
  const id = await contextMenu(e, [
    ...(one && !file ? [{ id: 'rename', label: S.rename }, { id: 'duplicate', label: S.duplicate }] : []), ...(one ? [{ id: 'example', label: S.addExample }] : []), { id: 'export', label: `${S.export}…` },
    ...(one ? [{ id: 'reveal', label: mac ? S.reveal : S.revealWin }] : []), null, file ? { id: 'close', label: S.close } : { id: 'trash', label: S.trash }]);
  if (id === 'close') await closeFile(paths[0]!);
  if (id === 'rename') await rename(paths[0]!);
  if (id === 'duplicate') await duplicate(paths[0]!);
  if (id === 'example') try { await flush(); await api.addPreset(paths[0]!); toast(S.exampleAdded(titleOf(paths[0]!))); } catch (err) { fail(err); }
  if (id === 'export') exportSheet(paths);
  if (id === 'reveal') await api.reveal(paths[0]!);
  if (id === 'trash') await trash(paths);
}
async function folderMenu(path: string, e: MouseEvent): Promise<void> {
  const id = await contextMenu(e, [{ id: 'new', label: S.newFolder }, ...(path ? [{ id: 'rename', label: S.rename }] : []), { id: 'export', label: `${S.export}…` }, { id: 'reveal', label: mac ? S.reveal : S.revealWin }, ...(path ? [null, { id: 'trash', label: S.trash }] : [])]);
  if (id === 'new') await createFolder(path);
  if (id === 'rename') await rename(path);
  if (id === 'export') exportSheet([path]);
  if (id === 'reveal') await api.reveal(path);
  if (id === 'trash') await trash([path]);
}

/* ── Placeholders and settings ── */
function showPlaceholders(anchor: Element): void {
  if (!current) return;
  const into = lastField;
  placeholderMenu(anchor, settings, (text) => {
    if (!into) { insertPlaceholder(text); return; }
    into.focus();
    into.setRangeText(`{{${text}}}`, into.selectionStart ?? into.value.length, into.selectionEnd ?? into.value.length, 'end');
    into.dispatchEvent(new Event('input'));
  }, showValues);
}
function editChip(el: HTMLElement): void {
  const frame = document.querySelector('.canvas iframe')!.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const anchor = h('span', { class: 'anchor', style: `left:${frame.left + r.left}px;top:${frame.top + r.top}px;width:${r.width}px;height:${r.height}px` });
  document.body.append(anchor);
  placeholderMenu(anchor, settings, (text) => insertPlaceholder(text, el), showValues, el.dataset.ph);
  setTimeout(() => anchor.remove(), 0);
}
async function saveSettings(s: Settings): Promise<void> { settings = await api.saveSettings(s); theme(); }
const showValues = () => valuesSheet(() => settings, saveSettings, flush);
const showSettings = () => settingsSheet(settings, saveSettings, async () => { await flush(); const s = await api.chooseLibrary(); if (s) { settings = s; current = null; folder = null; clearSearch(); await refresh(); } return s; });
function theme(): void {
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

async function about(): Promise<void> {
  const a = await api.about();
  sheet('Email Template Manager', [h('div', { class: 'mark big' }), h('p', { class: 'lead' }, `${a.version} · ${S.by}`), h('p', {}, S.about), h('p', { class: 'note' }, S.trademark), h('div', { class: 'cap' }, S.libraries), h('ul', { class: 'libs' }, ...a.licences.map((l) => h('li', {}, h('span', {}, `${l.name} ${l.version}`), h('small', {}, l.licence))))], [], { class: 'about' });
}

/* ── Start ── */
let searchTimer = 0;
let codeTimer = 0;
searchBox.addEventListener('input', () => { window.clearTimeout(searchTimer); searchTimer = window.setTimeout(async () => { query = searchBox.value.trim(); matches = query ? new Set(await api.search(query)) : null; draw(); }, 120); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); void importFiles(dropped(e.dataTransfer)); });
document.addEventListener('import-files', (e) => void importFiles((e as CustomEvent<Promise<[string, string][]>>).detail));
dropZone(list, '');
list.addEventListener('drop', (e) => e.stopPropagation(), true);

const commands: Record<string, () => unknown> = {
  new: create, open: openDialog, 'new-folder': () => createFolder(folder ?? ''), import: importDialog, export: () => exportSheet(), save, preview, outlook: openOutlook, settings: showSettings, values: showValues, about,
  undo: () => (codeFocused() ? codeUndo(true) : document.activeElement?.matches('input,textarea') ? document.execCommand('undo') : current && ed.execCommand('Undo')), redo: () => (codeFocused() ? codeUndo(false) : document.activeElement?.matches('input,textarea') ? document.execCommand('redo') : current && ed.execCommand('Redo')),
  search: () => (codeOpen() ? codeSearch() : searchBox.focus()), placeholder: () => showPlaceholders(toolbar.querySelector('.labelled')!), image: () => current && insertImage(), link: () => current && linkDialog(), table: () => current && openMenu('table'), source: () => setView(!codeOpen()),
};

void (async () => {
  settings = await api.settings();
  theme();
  await startEditor(target, { change: () => { touch(); refreshInspector(); window.clearTimeout(codeTimer); codeTimer = window.setTimeout(refreshCode, 300); }, state: () => { refreshToolbar(); refreshInspector(); }, chip: editChip, svg: confirmSvg });
  ed.on('focus', () => { lastField = null; applyCode(); refreshCode(); });
  watchMouse();
  startComponents(() => ({ language: settings.language, font: settings.font, company: settings.values.find((v) => v.name === 'company_name')?.value.trim() ?? '' }));
  new ResizeObserver(drawFrames).observe(ed.getBody());
  ed.on('load ResizeWindow input', drawFrames);
  ed.on('mousedown', () => document.dispatchEvent(new MouseEvent('mousedown')));
  onNative((event, id) => {
    if (event === 'changed') return void outsideChange().catch(fail);
    if (event === 'closing') return void flush().finally(() => api.close());
    if (id.startsWith('received:')) { void received(id.slice(9)).catch(fail); return; }
    if (id === 'unreadable') { toast(S.unreadable); return; }
    if (document.querySelector('dialog[open]') && !['undo', 'redo'].includes(id)) return;
    void commands[id]?.();
  });
  await refresh();
  const back = JSON.parse(sessionStorage.getItem('restart') ?? 'null') as { path: string; remote: boolean; folder: string | null; code: boolean } | null;
  sessionStorage.removeItem('restart');
  if (back) { ({ remote, folder } = back); await open(back.path); setView(back.code); } else await api.allowRemote(false);
  document.documentElement.dataset.ready = 'true';
})().catch(fail).finally(() => void api.ready());
