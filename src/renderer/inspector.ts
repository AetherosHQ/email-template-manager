// The sidebar for the selected table or image.
import { button, closePopover, field, h, iconButton, popover, select, toast, type IconName } from './dom';
import { grid, setBorders, type Choice } from './borders';
import { api } from './bridge';
import { change, ed, picked, fitTable, selectElement, sizeImage } from './editor';
import { asPng, bytesOf, type Picture } from './images';
import { componentOf, componentsPane, drawComponents, editComponent } from './components/panel';
import { colour, exec, hex, linkDialog, pickImage } from './toolbar';
import { S } from './strings';

type Cell = HTMLTableCellElement;
type Scope = 'cell' | 'row' | 'column' | 'table';

export const inspector = h('aside', { class: 'inspector', hidden: true, 'aria-label': S.inspector });
let scope: Scope = 'cell';
let last: Element | null = null;
let timer = 0;
let ratioLocked = true;
let paddingLinked = true;
const line = { width: 1, style: 'solid', colour: '#000000' };
const CLOSED = 'inspector-closed';

const style = (el: HTMLElement, prop: string, value: string) => ed.dom.setStyle(el, prop, value);
const attr = (el: HTMLElement, name: string, value: string | null) => ed.dom.setAttrib(el, name, value);
const px = (v: string) => Math.round(parseFloat(v)) || 0;

/* ── Controls ── */
/** Run `fn` once for each confirmed value: Enter, Tab, a click elsewhere, or the arrows. */
function confirmed(el: HTMLInputElement, fn: () => void): HTMLInputElement {
  el.dataset.was = el.value;
  const go = () => { if (el.value === el.dataset.was) return; el.dataset.was = el.value; fn(); };
  el.addEventListener('change', go);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  return el;
}
/** `key` finds the control again after the sidebar is drawn anew. */
function number(key: string, label: string, value: number, fn: (n: number) => void, min = 0, max = 3000): HTMLInputElement {
  const el = h('input', { class: 'input', type: 'number', min, max, value: String(value), 'data-key': key, 'aria-label': label });
  return confirmed(el, () => fn(Math.min(max, Math.max(min, Math.round(Number(el.value)) || 0))));
}
function choices<T extends string>(label: string, options: [T, string, IconName?][], value: T | undefined, fn: (v: T) => void): HTMLElement {
  return h('div', { class: 'seg', role: 'group', 'aria-label': label }, ...options.map(([v, text, pic]) => {
    const b = pic ? iconButton(pic, text, () => fn(v)) : h('button', { type: 'button', onclick: () => fn(v) }, text);
    b.dataset.active = String(v === value);
    return b;
  }));
}
function sides(key: string, label: string, values: number[], linked: boolean, link: (on: boolean) => void, fn: (v: number[]) => void): HTMLElement {
  const names = [S.top, S.right, S.bottom, S.left];
  const row = h('div', { class: 'four' }, ...values.map((v, i) => number(`${key}${i}`, `${label}: ${names[i]}`, v, (n) => fn(linked ? [n, n, n, n] : values.map((x, j) => (j === i ? n : x))))));
  const lock = iconButton('link', S.sameSides, () => { link(!linked); draw(); });
  lock.dataset.active = String(linked);
  return h('div', { class: 'field' }, h('div', { class: 'label' }, label, lock), row, h('div', { class: 'four hints' }, ...names.map((n) => h('small', {}, n))));
}
const section = (title: string, ...content: (HTMLElement | null)[]) => h('section', {}, h('div', { class: 'cap' }, title), ...content.filter((x): x is HTMLElement => !!x));
const pair = (...f: HTMLElement[]) => h('div', { class: 'pair' }, ...f);

/** Delete a table or an image, and leave the caret where it was. */
function removeElement(el: HTMLElement): void {
  ed.focus();
  change(() => {
    const range = ed.getDoc().createRange() as Range;
    range.setStartBefore(el);
    const parent = el.parentElement!;
    el.remove();
    if (!parent.childNodes.length) { parent.append(ed.dom.create(parent === ed.getBody() ? 'p' : 'br', {}, parent === ed.getBody() ? '<br>' : undefined)); ed.selection.setCursorLocation(parent.nodeName === 'BODY' ? parent.firstChild : parent, 0); } else ed.selection.setRng(range);
  });
}

/* ── Table ── */
const ownCells = (t: HTMLTableElement) => [...t.rows].flatMap((r) => [...r.cells]);

/** The cells the sidebar works on, from the selected ones. */
function widen(table: HTMLTableElement, base: Set<Cell>): Set<Cell> {
  if (scope === 'table') return new Set(ownCells(table));
  if (scope === 'cell') return base;
  const g = grid(table);
  const out = new Set<Cell>();
  if (scope === 'row') for (const row of g) { if (row.some((c) => base.has(c))) row.forEach((c) => out.add(c)); }
  else for (let c = 0; c < Math.max(...g.map((r) => r.length)); c++) if (g.some((r) => base.has(r[c]!))) g.forEach((r) => r[c] && out.add(r[c]!));
  return out;
}

/** Set the width of a table and keep the proportions of its columns. */
function tableWidth(table: HTMLTableElement, value: number, unit: 'px' | '%'): void {
  const total = table.offsetWidth || 1;
  const wasPercent = unitOf(table) === '%';
  const before = (!wasPercent && given(table, 'width')) || total;
  const cells = ownCells(table).filter((c) => c.style.width || c.getAttribute('width')).map((c) => [c, c.offsetWidth, parseFloat(c.style.width || c.getAttribute('width')!), /%/.test(c.style.width || c.getAttribute('width')!)] as const);
  setSize(table, 'width', value ? `${value}${unit}` : '');
  fitTable(table);
  if (!value) return;
  for (const [cell, shown, size, percent] of cells) {
    if (unit === '%') { if (!percent) setSize(cell, 'width', `${Math.round((shown / total) * 1000) / 10}%`); }
    else if (!percent) setSize(cell, 'width', `${Math.max(1, Math.round((wasPercent ? shown * (before / total) : size) * (value / before)))}px`);
  }
}
/** The size an element was given. A narrow window shows it smaller. */
const given = (el: HTMLElement, name: 'width' | 'height') => { const v = el.style[name] || el.getAttribute(name) || ''; return /^[\d.]+(px)?$/.test(v) ? px(v) : 0; };
const unitOf = (t: HTMLElement): 'px' | '%' => (/%/.test(t.style.width || t.getAttribute('width') || '') ? '%' : 'px');
/** Outlook for Windows reads the attribute, other apps the style. */
function setSize(el: HTMLElement, name: 'width' | 'height', value: string): void { style(el, name, value); attr(el, name, value.replace('px', '') || null); }

function tablePanel(table: HTMLTableElement, base: Set<Cell>): HTMLElement[] {
  const cells = [...widen(table, base)];
  const first = cells[0];
  if (!first) return [];
  const ts = getComputedStyle(table);
  const cs = getComputedStyle(first);
  const unit = unitOf(table);
  const width = unit === '%' ? px(table.style.width || table.getAttribute('width')!) : given(table, 'width') || table.offsetWidth;
  const each = (fn: (c: Cell) => void) => change(() => cells.forEach(fn));
  const align = table.getAttribute('align')?.toLowerCase();
  const op = (text: string, cmd: string, disabled = false) => { const b = button(text, () => { ed.focus(); if (!first.contains(ed.selection.getStart()) && !ed.selection.getStart().closest('td,th')) ed.selection.setCursorLocation(first, 0); exec(cmd); ed.dispatch('change'); }, { kind: 'ghost' }); b.disabled = disabled; return b; };
  const padding = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(px);
  const run = (choice: Choice) => change(() => setBorders(table, new Set(cells), choice, `${line.width}px ${line.style} ${line.colour}`, style));
  const side = (c: Choice, text: string) => h('button', { type: 'button', class: 'side', onclick: () => run(c) }, h('i', { class: `edge ${c}` }), text);
  const component = componentOf(table);
  const lineWidth = number('line', S.lineWidth, line.width, (n) => { line.width = n; }, 1, 20);
  return [
    component ? h('div', { class: 'acts one' }, button(S.editComponent(component.name), () => void editComponent(table), { icon: 'pencil', kind: 'primary' })) : null,
    section(S.table,
      h('div', { class: 'three' }, field(S.width, number('tw', S.tableWidth, width, (n) => change(() => tableWidth(table, unit === '%' ? Math.min(n, 100) : n, unit)))),
        field(S.unit, select([['px', 'px'], ['%', '%']], unit, (u) => change(() => tableWidth(table, u === '%' ? 100 : table.offsetWidth, u as 'px' | '%')), S.unit)),
        field(S.height, number('th', S.tableHeight, table.offsetHeight, (n) => change(() => setSize(table, 'height', n ? `${n}px` : ''))))),
      field(S.imageAlign, choices<string>(S.tableAlign, [['left', S.left, 'left'], ['center', S.centre, 'centre'], ['right', S.right, 'right']], align === 'center' || align === 'right' ? align : 'left', (v) => change(() => {
        attr(table, 'align', v === 'left' ? null : v);
        style(table, 'float', v === 'right' ? 'none' : '');
        style(table, 'margin-left', v === 'left' ? '' : 'auto');
        style(table, 'margin-right', v === 'left' ? '' : v === 'center' ? 'auto' : '0');
      }))),
      pair(field(S.cellBg, colour(S.tableBg, ts.backgroundColor, (c) => change(() => { style(table, 'background-color', c); attr(table, 'bgcolor', c || null); }))),
        field(S.cellGap, number('gap', S.cellGap, ts.borderCollapse === 'collapse' ? 0 : px(ts.borderSpacing), (n) => change(() => { attr(table, 'cellspacing', String(n)); style(table, 'border-collapse', n ? 'separate' : 'collapse'); style(table, 'border-spacing', n ? `${n}px` : ''); }), 0, 60)))),
    section(S.rowsCols, h('div', { class: 'ops' },
      op(S.rowAbove, 'mceTableInsertRowBefore'), op(S.rowBelow, 'mceTableInsertRowAfter'), op(S.colLeft, 'mceTableInsertColBefore'), op(S.colRight, 'mceTableInsertColAfter'),
      op(S.delRow, 'mceTableDeleteRow'), op(S.delCol, 'mceTableDeleteCol'), op(S.merge, 'mceTableMergeCells', base.size < 2), op(S.split, 'mceTableSplitCells', ![...base].some((c) => c.colSpan > 1 || c.rowSpan > 1)))),
    section(S.applyTo, choices<Scope>(S.applyTo, [['cell', base.size > 1 ? S.nCells(base.size) : S.oneCell], ['row', S.row], ['column', S.column], ['table', S.all]], scope, (v) => { scope = v; draw(); })),
    section(S.cells,
      pair(field(S.width, number('cw', S.cellWidth, given(first, 'width') || px(cs.width), (n) => each((c) => setSize(c, 'width', n ? `${n}px` : '')))), field(S.height, number('ch', S.cellHeight, px(cs.height), (n) => each((c) => setSize(c, 'height', n ? `${n}px` : ''))))),
      pair(field(S.imageAlign, choices<string>(S.textAlign, [['left', S.left, 'left'], ['center', S.centre, 'centre'], ['right', S.right, 'right']], cs.textAlign === 'start' ? 'left' : cs.textAlign.replace('-webkit-', ''), (v) => each((c) => { style(c, 'text-align', v); attr(c, 'align', v); }))),
        field(S.valign, select([['top', S.top], ['middle', S.middle], ['bottom', S.bottom]], cs.verticalAlign, (v) => each((c) => { style(c, 'vertical-align', v); attr(c, 'valign', v); }), S.valign))),
      field(S.cellBg, colour(S.cellColour, cs.backgroundColor, (v) => each((c) => { style(c, 'background-color', v); attr(c, 'bgcolor', v || null); }))),
      sides('pad', S.padding, padding, paddingLinked && new Set(padding).size === 1, (on) => { paddingLinked = on; if (on && new Set(padding).size > 1) setPadding(padding.map(() => padding[0]!)); }, (v) => setPadding(v))),
    section(S.borders,
      h('div', { class: 'three' }, field(S.width, lineWidth), field(S.style, select(LINES, line.style, (v) => { line.style = v; if (v === 'double' && line.width < 3) { line.width = 3; lineWidth.value = lineWidth.dataset.was = '3'; } }, S.style)), field(S.colour, colour(S.lineColour, line.colour, (c) => { if (c) line.colour = c; draw(); }))),
      h('div', { class: 'sides' }, side('all', S.all), side('outer', S.outer), side('inner', S.inner), side('top', S.top), side('right', S.right), side('bottom', S.bottom), side('left', S.left), side('none', S.none))),
    h('div', { class: 'acts' }, button(S.duplicate, () => change(() => { const c = table.cloneNode(true) as HTMLElement; c.querySelectorAll('[data-mce-selected]').forEach((x) => x.removeAttribute('data-mce-selected')); c.removeAttribute('data-mce-selected'); const gap = ed.dom.create('p', {}, '<br>'); table.after(gap, c); }), { icon: 'copy' }),
      button(S.delTable, () => removeElement(table), { icon: 'trash' })),
  ].filter((x): x is HTMLElement => !!x);
  function setPadding(v: number[]): void { each((c) => ['top', 'right', 'bottom', 'left'].forEach((s, i) => style(c, `padding-${s}`, `${v[i]}px`))); }
}
const LINES: [string, string][] = [['solid', S.solid], ['dashed', S.dashed], ['dotted', S.dotted], ['double', S.double]];

/* ── Image ── */
const fromWeb = (img: HTMLImageElement) => /^https?:/i.test(img.getAttribute('data-mce-src') ?? img.src);
const block = (img: HTMLElement) => ed.dom.getParent(img, 'p,div,td,th,li,h1,h2,h3,h4,h5,h6,center') as HTMLElement | null;

function imagePanel(img: HTMLImageElement): HTMLElement[] {
  const cs = getComputedStyle(img);
  const natural = (img.naturalHeight || img.offsetHeight || 1) / (img.naturalWidth || img.offsetWidth || 1);
  const resize = (w: number, hgt: number) => change(() => sizeImage(img, w, hgt));
  const shown = [parseFloat(cs.width) || img.width, parseFloat(cs.height) || img.height] as const;
  const w = given(img, 'width') || Math.round(shown[0]);
  const shape = shown[0] ? shown[1] / shown[0] : natural;
  const hgt = given(img, 'height') || Math.round(w * shape);
  const lock = button(S.keepShape, () => { ratioLocked = !ratioLocked; draw(); }, { icon: 'link', kind: 'ghost' });
  lock.dataset.active = String(ratioLocked);
  const margin = [cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft].map(px);
  const setMargin = (v: number[]) => { ['top', 'right', 'bottom', 'left'].forEach((s, i) => style(img, `margin-${s}`, v[i] ? `${v[i]}px` : '')); attr(img, 'hspace', v[1] && v[1] === v[3] ? String(v[1]) : null); attr(img, 'vspace', v[0] && v[0] === v[2] ? String(v[0]) : null); };
  const border = { width: cs.borderTopStyle === 'none' ? 0 : px(cs.borderTopWidth), style: cs.borderTopStyle === 'none' ? 'solid' : cs.borderTopStyle, colour: cs.borderTopStyle === 'none' ? line.colour : hex(cs.borderTopColor) };
  const setBorder = (b: Partial<typeof border>) => { const n = { ...border, ...b }; change(() => { style(img, 'border', n.width ? `${n.width}px ${n.style} ${n.colour}` : ''); attr(img, 'border', n.width ? null : '0'); }); };
  const holder = block(img);
  const alignment = holder ? getComputedStyle(holder).textAlign.replace('-webkit-', '') : 'left';
  const alt = h('input', { class: 'input', value: img.alt, 'data-key': 'alt', 'aria-label': S.alt });
  confirmed(alt, () => change(() => attr(img, 'alt', alt.value)));
  const a = ed.dom.getParent(img, 'a[href]') as HTMLAnchorElement | null;
  const info = h('small', {}, S.pixels(img.naturalWidth, img.naturalHeight));
  if (!fromWeb(img)) void bytesOf(img.src).then((b) => { info.textContent = `${S.pixels(img.naturalWidth, img.naturalHeight)} · ${b.type.replace('image/', '').toUpperCase()} · ${b.size < 1e6 ? `${Math.max(1, Math.round(b.size / 1024))} KB` : `${(b.size / 1048576).toFixed(1)} MB`}`; }).catch(() => {});
  const part = componentOf(img);
  return [
    part ? h('div', { class: 'acts one' }, button(S.editComponent(part.name), () => void editComponent(img), { icon: 'pencil', kind: 'primary' })) : null,
    h('div', { class: 'acts' },
      button(S.replace, () => pickImage((p: Picture) => change(() => { const now = given(img, 'width') || Math.round(parseFloat(getComputedStyle(img).width)) || p.width; ed.dom.setAttribs(img, { src: p.src, 'data-mce-src': p.src }); sizeImage(img, now, (now * p.height) / p.width, p.height / p.width); })), { icon: 'image' }),
      button(S.download, () => void download(img), { icon: 'download' }), button(S.copy, () => void copy(img), { icon: 'copy' }),
      button(S.delete, () => removeElement(a && a.childNodes.length === 1 ? a : img), { icon: 'trash' })),
    section(S.size,
      pair(field(S.width, number('iw', S.imageWidth, w, (n) => resize(n, ratioLocked ? n * shape : hgt), 1)), field(S.height, number('ih', S.imageHeight, hgt, (n) => resize(ratioLocked ? n / shape : w, n), 1))),
      h('div', { class: 'row' }, lock, button(S.originalSize, () => resize(img.naturalWidth, img.naturalHeight), { kind: 'ghost' })), info),
    section(S.position,
      pair(field(S.imageAlign, choices<string>(S.imagePosition, [['left', S.left, 'left'], ['center', S.centre, 'centre'], ['right', S.right, 'right']], alignment === 'start' ? 'left' : alignment, (v) => holder && change(() => { style(img, 'float', ''); attr(img, 'align', null); style(holder, 'text-align', v); if (/^T[DH]$/.test(holder.nodeName)) attr(holder, 'align', v); }))),
        field(S.wrap, select([['none', S.none], ['left', S.left], ['right', S.right]], cs.float, (v) => change(() => { const on = v !== 'none'; style(img, 'float', on ? v : ''); attr(img, 'align', on ? v : null); setMargin(v === 'left' ? [0, 12, 6, 0] : v === 'right' ? [0, 0, 6, 12] : [0, 0, 0, 0]); }), S.wrap))),
      sides('mar', S.space, margin, false, () => change(() => setMargin(margin.map(() => margin[0]!))), (v) => change(() => setMargin(v)))),
    section(S.borders,
      h('div', { class: 'three' }, field(S.width, number('bw', S.lineWidth, border.width, (n) => setBorder({ width: n }), 0, 40)), field(S.style, select(LINES, border.style, (v) => setBorder({ style: v, width: Math.max(border.width, v === 'double' ? 3 : 1) }), S.style)), field(S.colour, colour(S.lineColour, border.colour, (c) => setBorder(c ? { colour: c, width: border.width || 1 } : { width: 0 })))),
      field(S.corners, number('rad', S.corners, px(cs.borderTopLeftRadius), (n) => change(() => style(img, 'border-radius', n ? `${n}px` : '')), 0, 600), S.cornersHint)),
    section(S.details, field(S.alt, alt, S.altHint),
      field(S.link, h('button', { type: 'button', class: 'input link', onclick: () => { selectElement(img); linkDialog(); } }, a?.getAttribute('href') || S.addLink))),
  ].filter((x): x is HTMLElement => !!x);
}

const base64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^[^,]*,/, '')); r.onerror = () => no(r.error); r.readAsDataURL(b); });
async function download(img: HTMLImageElement): Promise<void> {
  try {
    if (fromWeb(img)) { await api.link(img.getAttribute('data-mce-src') ?? img.src); return; }
    const b = await bytesOf(img.src);
    const ext = b.type.replace('image/', '').replace('jpeg', 'jpg').replace(/\W.*/, '') || 'png';
    const name = img.alt.replace(/[\\/:*?"<>|{}\u0000-\u001f]+/g, ' ').trim().slice(0, 60) || S.image;
    if (await api.saveImage(`${name}.${ext}`, await base64(b))) toast(S.imageSaved);
  } catch (e) { console.warn(e); toast(S.failed); }
}
async function copy(img: HTMLImageElement): Promise<void> {
  if (fromWeb(img)) { toast(S.webImage); return; }
  try { await api.copyImage(await base64(await bytesOf(await asPng(img.src)))); toast(S.imageCopied); } catch (e) { console.warn(e); toast(S.failed); }
}

/* ── Drawing ── */
const frames = new Map<string, HTMLElement>();
/** Outline the selection in the message. The frames sit outside the body, so they never reach the file. */
function frame(name: string, els: Element[]): void {
  const d: Document = ed.getDoc();
  let f = frames.get(name);
  if (!f?.isConnected) { f = d.createElement('div'); f.className = `frame ${name}`; d.documentElement.append(f); frames.set(name, f); }
  const r = els.map((e) => e.getBoundingClientRect());
  f.style.display = r.length ? 'block' : 'none';
  if (!r.length) return;
  const [l, t, right, b] = [Math.min(...r.map((x) => x.left)), Math.min(...r.map((x) => x.top)), Math.max(...r.map((x) => x.right)), Math.max(...r.map((x) => x.bottom))];
  const win = d.defaultView!;
  Object.assign(f.style, { left: `${l + win.scrollX}px`, top: `${t + win.scrollY}px`, width: `${right - l}px`, height: `${b - t}px` });
}
export function drawFrames(): void {
  if (!ed?.initialized) return;
  const p = picked();
  const el = p.image ?? p.table;
  frame('whole', el ? [el] : []);
  frame('part', !p.image && p.table && (scope !== 'cell' || p.cells.size > 1) && !inspector.hidden ? [...widen(p.table, p.cells)] : []);
}

/** The sidebar has two sides: components to add, and the settings of what is selected. */
let tab: 'add' | 'edit' = 'edit';
let adding = false;
let drawn = false;
function header(): HTMLElement {
  const side = (name: typeof tab, text: string) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === name), onclick: () => { tab = name; adding = name === 'add'; draw(); } }, text);
  return h('header', {}, h('div', { class: 'tabs', role: 'tablist' }, side('add', S.components), side('edit', S.inspectorTab)), iconButton('x', S.close, () => { localStorage.setItem(CLOSED, '1'); adding = false; tab = 'edit'; show(false); }));
}
function drawAdd(): void {
  if (!drawn) { drawn = true; drawComponents(); }
  if (componentsPane.parentElement !== inspector) inspector.replaceChildren(header(), componentsPane);
}

function draw(): void {
  window.clearTimeout(timer);
  const p = picked();
  const el = p.image ?? p.table;
  if (el && inspector.hidden && !localStorage.getItem(CLOSED)) { if (pressed) return; show(true); }
  drawFrames();
  // The size handles go away when the message loses the focus to the sidebar: bring them back.
  // Two selections in quick succession leave them on the first one, such as a table before an image: move them.
  if (el) {
    const others = [...ed.getBody().querySelectorAll('table[data-mce-selected],img[data-mce-selected]')].filter((x) => x !== el) as Element[];
    others.forEach((x) => x.removeAttribute('data-mce-selected'));
    if (others.length || !ed.hasFocus()) ed.selection.controlSelection.showResizeRect(el);
  }
  if (inspector.hidden) return;
  if (el !== last) tab = el ? 'edit' : adding ? 'add' : 'edit';
  if (tab === 'add') { last = el; drawAdd(); return; }
  const active = document.activeElement as HTMLInputElement | null;
  const key = active && inspector.contains(active) ? active.dataset.key : undefined;
  // A value being typed stays until it is confirmed.
  if (key && el === last && active!.value !== active!.dataset.was) return;
  if (el !== last && !(p.image && last && p.table === last)) scope = 'cell';
  const top = el === last ? inspector.querySelector('.scroll')?.scrollTop ?? 0 : 0;
  last = el;
  const crumb = (e: HTMLElement, name: string) => h('button', { type: 'button', 'data-active': String(e === el), onclick: () => { selectElement(e); draw(); } }, name);
  const path = [...p.tables.map((t, i) => crumb(t, p.tables.length > 1 ? S.nthTable(i + 1) : S.table)), ...(p.image ? [crumb(p.image, S.image)] : [])];
  const body = h('div', { class: 'scroll' }, ...(p.image ? imagePanel(p.image) : p.table ? tablePanel(p.table, p.cells) : [h('p', { class: 'note' }, S.selectHint)]));
  inspector.replaceChildren(header(), ...(path.length ? [h('nav', { class: 'crumbs' }, ...path)] : []), body);
  body.scrollTop = top;
  if (key) { const again = inspector.querySelector<HTMLInputElement>(`[data-key="${key}"]`); again?.focus({ preventScroll: true }); again?.select(); }
}
function show(on: boolean): void { inspector.hidden = !on; document.querySelector('main')!.classList.toggle('inspecting', on); if (!on) drawFrames(); }
/** Opening the sidebar moves the message. While the mouse button is down that would select the cells it moves over, so it waits. */
let pressed = false;
export function watchMouse(): void {
  ed.on('mousedown', () => { pressed = true; });
  const up = () => { if (pressed) { pressed = false; refreshInspector(); } };
  ed.on('mouseup dragend drop', up);
  ed.on('mousemove', (e: MouseEvent) => { if (!e.buttons) up(); });
  document.addEventListener('mousemove', (e) => { if (!e.buttons) up(); });
}
/** Follow the selection, once for a group of events. */
export function refreshInspector(): void { window.clearTimeout(timer); timer = window.setTimeout(draw, 30); }
export function openInspector(): void { localStorage.removeItem(CLOSED); adding = false; tab = 'edit'; show(true); draw(); }
export function openComponents(): void { localStorage.removeItem(CLOSED); adding = true; tab = 'add'; last = picked().image ?? picked().table; show(true); draw(); }
