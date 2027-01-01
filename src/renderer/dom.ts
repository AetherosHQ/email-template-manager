import { S } from './strings';

declare global { interface Window { flushEdits?: () => Promise<void>; hugerte: any } }

type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'value' || k === 'checked' || k === 'htmlFor' || k === 'textContent') (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c || c === ''));
  return el;
}

import folderOpen from 'lucide-static/icons/folder-open.svg';
import undo from 'lucide-static/icons/undo-2.svg';
import redo from 'lucide-static/icons/redo-2.svg';
import bold from 'lucide-static/icons/bold.svg';
import italic from 'lucide-static/icons/italic.svg';
import underline from 'lucide-static/icons/underline.svg';
import strike from 'lucide-static/icons/strikethrough.svg';
import colour from 'lucide-static/icons/baseline.svg';
import highlight from 'lucide-static/icons/highlighter.svg';
import fill from 'lucide-static/icons/paint-bucket.svg';
import left from 'lucide-static/icons/text-align-start.svg';
import centre from 'lucide-static/icons/text-align-center.svg';
import right from 'lucide-static/icons/text-align-end.svg';
import justify from 'lucide-static/icons/text-align-justify.svg';
import bullets from 'lucide-static/icons/list.svg';
import numbers from 'lucide-static/icons/list-ordered.svg';
import outdent from 'lucide-static/icons/list-indent-decrease.svg';
import indent from 'lucide-static/icons/list-indent-increase.svg';
import spacing from 'lucide-static/icons/move-vertical.svg';
import link from 'lucide-static/icons/link.svg';
import image from 'lucide-static/icons/image.svg';
import table from 'lucide-static/icons/table.svg';
import borders from 'lucide-static/icons/grid-2x2.svg';
import blocks from 'lucide-static/icons/blocks.svg';
import pencil from 'lucide-static/icons/pencil.svg';
import braces from 'lucide-static/icons/braces.svg';
import code from 'lucide-static/icons/code.svg';
import clear from 'lucide-static/icons/remove-formatting.svg';
import plus from 'lucide-static/icons/plus.svg';
import folder from 'lucide-static/icons/folder.svg';
import folderPlus from 'lucide-static/icons/folder-plus.svg';
import inbox from 'lucide-static/icons/layers.svg';
import download from 'lucide-static/icons/download.svg';
import upload from 'lucide-static/icons/upload.svg';
import eye from 'lucide-static/icons/eye.svg';
import send from 'lucide-static/icons/external-link.svg';
import settings from 'lucide-static/icons/settings.svg';
import x from 'lucide-static/icons/x.svg';
import search from 'lucide-static/icons/search.svg';
import trash from 'lucide-static/icons/trash-2.svg';
import more from 'lucide-static/icons/ellipsis.svg';
import save from 'lucide-static/icons/save.svg';
import copy from 'lucide-static/icons/copy.svg';
import clip from 'lucide-static/icons/paperclip.svg';
import down from 'lucide-static/icons/chevron-down.svg';
const ICONS = { folderOpen, blocks, pencil, undo, redo, bold, italic, underline, strike, colour, highlight, fill, left, centre, right, justify, bullets, numbers, outdent, indent, spacing, link, image, table, borders, braces, code, clear, plus, folder, folderPlus, inbox, download, upload, eye, send, settings, x, search, trash, more, save, copy, clip, down };
export type IconName = keyof typeof ICONS;

export function icon(name: IconName): HTMLElement {
  const span = h('span', { class: 'icon', 'aria-hidden': 'true' });
  span.innerHTML = ICONS[name].replace(/<!--[\s\S]*?-->/, '');
  return span;
}

export function button(label: string, onclick: (e: MouseEvent) => void, o: { icon?: IconName; kind?: 'primary' | 'ghost' | 'danger'; tip?: string } = {}): HTMLButtonElement {
  return h('button', { type: 'button', class: `btn ${o.kind ?? ''}`, onclick, 'data-tip': o.tip }, o.icon && icon(o.icon), h('span', {}, label));
}
export function iconButton(name: IconName, tip: string, onclick: (e: MouseEvent) => void): HTMLButtonElement {
  return h('button', { type: 'button', class: 'icon-btn', 'aria-label': tip, 'data-tip': tip, onclick, onmousedown: (e: Event) => e.preventDefault() }, icon(name));
}
export function select(options: [string, string][], value: string, onchange: (v: string) => void, label: string): HTMLSelectElement {
  const el = h('select', { class: 'input', 'aria-label': label, onchange: () => onchange(el.value) }, ...options.map(([v, t]) => h('option', { value: v }, t)));
  if (!options.some(([v]) => v === value) && value) el.append(h('option', { value }, value));
  el.value = value;
  return el;
}
let fieldId = 0;
export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  control.id ||= `f${++fieldId}`;
  return h('div', { class: 'field' }, h('label', { htmlFor: control.id }, label), control, hint && h('small', {}, hint));
}

/* Toasts */
let toastTimer = 0;
export function toast(text: string, action?: { label: string; run: () => void }): void {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: 'toast', role: 'status' }, h('span', {}, text), action && h('button', { type: 'button', onclick: () => { el.remove(); action.run(); } }, action.label));
  document.body.append(el);
  toastTimer = window.setTimeout(() => el.remove(), action ? 8000 : 3500);
}
export const fail = (e: unknown) => { console.error(e); toast(S.failed); };

/* Dialogs */
export function sheet(title: string, content: Child[], actions: Child[], o: { wide?: boolean; onclose?: () => void; class?: string } = {}): HTMLDialogElement {
  const el = h('dialog', { class: `sheet ${o.wide ? 'wide' : ''} ${o.class ?? ''}`, 'aria-label': title, onclose: () => { el.remove(); o.onclose?.(); } },
    h('header', {}, h('h2', {}, title), iconButton('x', S.close, () => el.close())),
    h('div', { class: 'sheet-body' }, ...content),
    actions.length ? h('footer', {}, ...actions) : null);
  el.addEventListener('mousedown', (e) => { if (e.target === el) el.close(); });
  document.body.append(el);
  el.showModal();
  return el;
}

export function prompt(title: string, value: string, action: string): Promise<string | null> {
  return new Promise((done) => {
    let result: string | null = null;
    const input = h('input', { class: 'input', value });
    const ok = () => { if (input.value.trim()) { result = input.value.trim(); el.close(); } };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    const el = sheet(title, [field(S.name, input)], [button(S.cancel, () => el.close(), { kind: 'ghost' }), button(action, ok, { kind: 'primary' })], { onclose: () => done(result) });
    input.select();
  });
}

/** Ask before something that cannot be taken back in one step. */
export function confirm(message: string, detail: string, action: string): Promise<boolean> {
  return new Promise((done) => {
    let yes = false;
    const el = sheet(message, detail ? [h('p', { class: 'lead' }, detail)] : [], [button(S.cancel, () => el.close(), { kind: 'ghost' }), button(action, () => { yes = true; el.close(); }, { kind: 'primary' })], { onclose: () => done(yes), class: 'confirm' });
  });
}

/** Ask what to do with edits that are not in their file yet. Null keeps everything as it is. */
export function askSave(message: string, detail: string): Promise<'save' | 'drop' | null> {
  return new Promise((done) => {
    let answer: 'save' | 'drop' | null = null;
    const pick = (a: typeof answer) => { answer = a; el.close(); };
    const el = sheet(message, [h('p', { class: 'lead' }, detail)], [button(S.cancel, () => pick(null), { kind: 'ghost' }), button(S.dontSave, () => pick('drop')), button(S.saveToFile, () => pick('save'), { kind: 'primary' })], { onclose: () => done(answer), class: 'confirm' });
    el.querySelector<HTMLElement>('.primary')!.focus();
  });
}

/** The menu for a right-click or the ••• button. Resolves to the id picked, or null. */
export interface MenuEntry { id: string; label: string }
export function contextMenu(e: MouseEvent, items: (MenuEntry | null)[]): Promise<string | null> {
  return new Promise((done) => {
    const from = document.activeElement as HTMLElement | null;
    let picked: string | null = null;
    const list = items.map((i) => (i ? h('button', { type: 'button', class: 'line', role: 'menuitem', onclick: () => { picked = i.id; close(); } }, i.label) : h('hr')));
    const at = (e.currentTarget as Element | null)?.classList.contains('icon-btn') ? (e.currentTarget as Element) : new DOMRect(e.clientX, e.clientY - 6, 0, 0);
    const close = popover(at, list, { class: 'list menu', onclose: () => { from?.focus(); done(picked); } });
    const buttons = list.filter((b): b is HTMLButtonElement => b.nodeName === 'BUTTON');
    buttons[0]?.parentElement?.addEventListener('keydown', (k) => {
      const step = k.key === 'ArrowDown' ? 1 : k.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      k.preventDefault();
      buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) % buttons.length]!.focus();
    });
    if (buttons[0]?.isConnected) buttons[0].focus({ focusVisible: false } as FocusOptions); else done(null);
  });
}

/* Popovers, one at a time */
let closePop: (() => void) | null = null;
export function popover(anchor: Element | DOMRect, content: Child[], o: { class?: string; onclose?: () => void } = {}): () => void {
  const same = closePop && anchor instanceof Element && anchor.getAttribute('aria-expanded') === 'true';
  closePop?.();
  if (same) return () => {};
  const el = h('div', { class: `pop ${o.class ?? ''}` }, ...content);
  // Everything outside an open window is out of reach, so a popover of that window goes inside it.
  ((anchor instanceof Element && anchor.closest('dialog')) || document.body).append(el);
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
  if (anchor instanceof Element) anchor.setAttribute('aria-expanded', 'true');
  const place = () => {
    el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
    const below = r.bottom + 6;
    el.style.top = `${below + el.offsetHeight > innerHeight - 8 ? Math.max(8, innerHeight - el.offsetHeight - 8) : below}px`;
  };
  place();
  // The content can grow, for example when a colour is added.
  const grow = new ResizeObserver(place);
  grow.observe(el);
  const outside = (e: Event) => { if (!el.contains(e.target as Node) && !(anchor instanceof Element && anchor.contains(e.target as Node))) close(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener('mousedown', outside, true);
  document.addEventListener('keydown', key, true);
  const close = () => {
    if (closePop !== close) return;
    closePop = null;
    grow.disconnect();
    el.remove();
    if (anchor instanceof Element) anchor.removeAttribute('aria-expanded');
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', key, true);
    o.onclose?.();
  };
  closePop = close;
  return close;
}
export const closePopover = () => closePop?.();

/* One tooltip for the whole window, kept inside its edges. */
const tip = h('div', { class: 'tip', role: 'tooltip', hidden: true });
let tipTimer = 0;
document.addEventListener('mouseover', (e) => {
  const el = (e.target as Element).closest?.<HTMLElement>('[data-tip]');
  window.clearTimeout(tipTimer);
  tip.hidden = true;
  if (!el || el.hasAttribute('aria-expanded')) return;
  tipTimer = window.setTimeout(() => {
    if (!el.isConnected || el.hasAttribute('aria-expanded')) return;
    (el.closest('dialog') ?? document.body).append(tip);
    tip.textContent = el.dataset.tip!;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const below = r.bottom + 7 + tip.offsetHeight < innerHeight;
    tip.style.left = `${Math.max(6, Math.min(r.left + r.width / 2 - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 6))}px`;
    tip.style.top = `${below ? r.bottom + 7 : r.top - 7 - tip.offsetHeight}px`;
  }, 450);
});
document.addEventListener('mousedown', () => { window.clearTimeout(tipTimer); tip.hidden = true; });

/** Read what was dropped, folders included. Files that are not templates are listed without their contents. */
export async function dropped(data: DataTransfer | null): Promise<[string, string][]> {
  // The list empties once the event is over, so the entries are taken first.
  const entries = [...(data?.items ?? [])].map((i) => i.webkitGetAsEntry()).filter((e): e is FileSystemEntry => !!e);
  const out: [string, string][] = [];
  const visit = async (e: FileSystemEntry, dir: string): Promise<void> => {
    if (e.name.startsWith('.')) return;
    if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
        if (!some.length) return;
        for (const c of some) await visit(c, `${dir}${e.name}/`);
      }
    }
    if (!/\.(emltpl|eml)$/i.test(e.name)) { out.push([dir + e.name, '']); return; }
    const file = await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no));
    const url = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(file); });
    out.push([dir + e.name, url.slice(url.indexOf(',') + 1)]);
  };
  for (const e of entries) await visit(e, '');
  return out;
}
// Safari's engine does not focus a button on click; the lists need it for the arrow and Delete keys.
document.addEventListener('click', (e) => (e.target as Element).closest?.<HTMLElement>('button.item, button.folder')?.focus({ preventScroll: true }), true);
// The browser's own menu (Reload, Back) stays away; text fields keep theirs.
document.addEventListener('contextmenu', (e) => { if (!(e.target as Element).closest?.('input, textarea, .cm-content')) e.preventDefault(); });
