// The list of components in the sidebar, and the windows for the ones that hold data.
import { button, field, h, iconButton, select, sheet, toast } from '../dom';
import { addLogo, bandFont, hasLogo, lastLogo, loadLogos } from './band';
import { change, ed, insertBlock, roomAt, spot, type Spot } from '../editor';
import { thumb } from '../gallery';
import { colour, pickImage } from '../toolbar';
import { S } from '../strings';
import { build, esc, GROUPS, iso, starting, textBand, today, type Component, type Editable, type Options, type Row, type Task } from './index';

const COLOUR = 'component-colour';
const THUMB = 310;
/** What the components take from the settings. */
let own: () => { language: string; font: string; company: string } = () => ({ language: 'en', font: 'Arial, sans-serif', company: '' });
const language = () => own().language;
const context = (w: number) => ({ w, colour: accent, language: language(), company: own().company });
let accent = '#333333';
try { const saved = localStorage.getItem(COLOUR); if (saved && /^#[0-9a-f]{6}$/i.test(saved)) accent = saved; } catch { /* no storage */ }

/** Add a component after the caret, or where it was dropped. */
async function add(c: Component, at: Spot = spot()): Promise<void> {
  const w = roomAt(at);
  if (!c.edit) { insertBlock(c.html(context(w)), at); return; }
  const first = starting(c.edit, accent);
  if (isBand(c.edit)) Object.assign(first, { text: own().company, logo: c.edit === 'header' ? lastLogo() : '' });
  const o = await ask(c.edit, first, S.insert);
  if (o) insertBlock(build(c.edit, w, language(), o) + (c.after?.(context(w)) ?? ''), at);
}

const isBand = (k: Editable) => k === 'header' || k === 'footer';

/* ── The list ── */
let dragged: Component | null = null;
const search = h('input', { class: 'input', type: 'search', placeholder: S.searchComponents, 'aria-label': S.searchComponents });
const list = h('div', { class: 'parts' });
const tint = h('div', { class: 'row tint' });
export const componentsPane = h('div', { class: 'components' }, h('div', { class: 'parts-head' }, search, tint), h('div', { class: 'scroll' }, list));

function filter(): void {
  const q = search.value.trim().toLowerCase();
  let any = false;
  for (const g of list.querySelectorAll<HTMLElement>('.part-group')) {
    let some = false;
    for (const c of g.querySelectorAll<HTMLElement>('.part')) { c.hidden = !!q && !c.dataset.words!.includes(q); some ||= !c.hidden; }
    g.hidden = !some;
    any ||= some;
  }
  list.querySelector<HTMLElement>('.note')!.hidden = any;
}
search.addEventListener('input', filter);

function card(c: Component): HTMLElement {
  return h('button', { type: 'button', class: 'part', draggable: 'true', title: c.edit ? S.componentEditHint : undefined, 'data-words': `${c.name} ${c.words ?? ''}`.toLowerCase(),
    onclick: () => void add(c),
    ondragstart: (e: DragEvent) => { dragged = c; e.dataTransfer?.setData('application/x-component', c.name); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'; },
    ondragend: () => { dragged = null; mark(null); } },
    thumb(c.html(context(THUMB)), '', THUMB + 40), h('span', {}, c.name));
}
export function drawComponents(): void {
  bandFont(own().font);
  tint.replaceChildren(h('small', {}, S.componentColour), colour(S.componentColour, accent, (c) => { accent = c || '#333333'; try { localStorage.setItem(COLOUR, accent); } catch { /* no storage */ } drawComponents(); }));
  list.replaceChildren(...GROUPS.map((g) => h('div', { class: 'part-group' }, h('div', { class: 'cap' }, g.name), h('div', { class: 'part-grid' }, ...g.items.map(card)))), h('p', { class: 'note', hidden: true }, S.noResults));
  filter();
}

/* ── Dragging into the message ── */
let bar: HTMLElement | null = null;
/** Show where the component will land. */
function mark(at: Spot | null): void {
  const d: Document = ed.getDoc();
  if (!bar?.isConnected) { bar = d.createElement('div'); bar.className = 'drop-line'; d.documentElement.append(bar); }
  bar.style.display = at ? 'block' : 'none';
  if (!at) return;
  const win = d.defaultView!, r = (at.near ?? at.box).getBoundingClientRect(), b = at.box.getBoundingClientRect(), cs = win.getComputedStyle(at.box);
  const left = b.left + parseFloat(cs.paddingLeft);
  Object.assign(bar.style, { left: `${left + win.scrollX}px`, width: `${Math.min(600, b.right - parseFloat(cs.paddingRight) - left)}px`, top: `${(at.before ? r.top - 3 : r.bottom + 1) + win.scrollY}px` });
}
export function startComponents(get: typeof own): void {
  own = get;
  void loadLogos();
  const over = (e: DragEvent) => { if (!dragged) return; e.preventDefault(); e.stopImmediatePropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; mark(spot(e)); };
  ed.on('dragenter', over, true);
  ed.on('dragover', over, true);
  ed.on('dragleave', (e: DragEvent) => { if (dragged && !e.relatedTarget) mark(null); });
  // The words of a picture cannot be typed over, so a double click opens its window.
  ed.on('dblclick', (e: MouseEvent) => { const t = (e.target as HTMLElement).closest<HTMLElement>('table.etm-band'); if (t && componentOf(t)) { e.preventDefault(); void editComponent(t); } });
  ed.on('drop', (e: DragEvent) => { const c = dragged; if (!c) return; e.preventDefault(); e.stopImmediatePropagation(); dragged = null; mark(null); void add(c, spot(e)); }, true);
}

/* ── Components with data ── */
const NAMES: Record<Editable, string> = { calendar: S.calendar, gantt: S.gantt, bars: S.barChart, progress: S.progress, header: S.header, footer: S.footer };
/** The component around a table, when it can be changed in its own window. */
export function componentOf(t: HTMLElement): { table: HTMLTableElement; kind: Editable; name: string } | null {
  const el = t.closest<HTMLTableElement>('table[data-component]');
  const kind = el?.dataset.component as Editable | undefined;
  return el && kind && Object.hasOwn(NAMES, kind) ? { table: el, kind, name: NAMES[kind] } : null;
}
export async function editComponent(t: HTMLElement): Promise<void> {
  const c = componentOf(t);
  if (!c) return;
  let now: Options;
  try { now = { ...starting(c.kind, accent), ...JSON.parse(c.table.dataset.options ?? '') as Options }; } catch { now = starting(c.kind, accent); }
  const o = await ask(c.kind, now, S.apply);
  if (!o) return;
  if (!c.table.isConnected) { toast(S.failed); return; }
  // In a narrow window the table is drawn smaller than it is.
  const width = Math.max(240, parseFloat(c.table.style.width) && !c.table.style.width.includes('%') ? parseFloat(c.table.style.width) : c.table.offsetWidth);
  change(() => {
    const holder = ed.getDoc().createElement('div') as HTMLElement;
    holder.innerHTML = build(c.kind, width, language(), o);
    const next = holder.firstElementChild!;
    for (const a of ['align']) { const v = c.table.getAttribute(a); if (v) next.setAttribute(a, v); }
    c.table.replaceWith(next);
    ed.selection.select(next);
  });
}

/** Replace a picture header or footer with one whose words are text. */
function bandToText(c: { table: HTMLTableElement; kind: Editable }): void {
  let o: Options = { colour: accent };
  try { o = { ...o, ...JSON.parse(c.table.dataset.options ?? '') as Options }; } catch { /* keep the colour of the components */ }
  const words = (v: unknown) => (typeof v === 'string' ? esc(v.trim()) : '');
  const colour = /^#[0-9a-f]{6}$/i.test(String(o.colour)) ? String(o.colour) : accent;
  change(() => {
    const holder = ed.getDoc().createElement('div') as HTMLElement;
    holder.innerHTML = textBand(Math.max(240, parseFloat(c.table.style.width) || 600), colour, words(o.text) || (own().company ? esc(own().company) : S.bandName), words(o.second), c.kind === 'header');
    const next = holder.firstElementChild!;
    c.table.replaceWith(next);
    ed.selection.setCursorLocation(next.querySelector('p')!, 0);
  });
}
/** The buttons for a component with its own window. */
export function componentActions(t: HTMLElement): HTMLElement | null {
  const c = componentOf(t);
  return c && h('div', { class: 'acts one' }, button(S.editComponent(c.name), () => void editComponent(t), { icon: 'pencil', kind: 'primary' }), ...(isBand(c.kind) ? [button(S.bandToText, () => bandToText(c))] : []));
}

function ask(kind: Editable, o: Options, action: string): Promise<Options | null> {
  return new Promise((done) => {
    let result: Options | null = null;
    let tint = o.colour;
    const swatch = h('div', {});
    let changed = () => {};
    const paint = () => swatch.replaceChildren(colour(S.colour, tint, (c) => { tint = c || tint; paint(); changed(); }));
    paint();
    const body = h('div', { class: 'data-rows' });
    let read: () => Options | null;
    const text = (value: string, label: string, type = 'text') => h('input', { class: 'input', type, value, 'aria-label': label });
    /** Rows a person can add and remove. */
    const rows = <T>(items: T[], titles: string[], make: (x: T) => HTMLInputElement[], fresh: () => T): HTMLInputElement[][] => {
      const all: HTMLInputElement[][] = [];
      const holder = h('div', { class: `data-list c${titles.length}` }, ...titles.map((t) => h('small', {}, t)), h('span', {}));
      const put = (x: T) => { const inputs = make(x); all.push(inputs); const bin = iconButton('trash', S.remove, () => { if (all.length < 2) return; all.splice(all.indexOf(inputs), 1); inputs.forEach((i) => i.remove()); bin.remove(); }); holder.append(...inputs, bin); return inputs; };
      items.forEach(put);
      body.append(holder, h('div', { class: 'row' }, button(S.addRow, () => { if (all.length < 40) { const i = put(fresh()); i[0]!.focus(); i[0]!.scrollIntoView({ block: 'nearest' }); } }, { icon: 'plus', kind: 'ghost' })));
      return all;
    };
    if (isBand(kind)) {
      const first = text(o.text ?? '', S.bandText), second = text(o.second ?? '', S.bandSecond);
      let logo = o.logo && hasLogo(o.logo) ? o.logo : '';
      const view = h('div', { class: 'band-view' }), choose = h('div', { class: 'row' });
      const now = (): Options => ({ colour: tint, text: first.value, second: second.value, logo });
      changed = () => { bandFont(own().font); view.innerHTML = build(kind, 520, language(), now()); };
      const logoRow = () => choose.replaceChildren(button(logo ? S.changeLogo : S.addLogo, () => pickImage((p) => { void addLogo(p.src).then((id) => { logo = id; logoRow(); changed(); }).catch(() => toast(S.badImage)); }), { icon: 'image' }), ...(logo ? [button(S.removeLogo, () => { logo = ''; logoRow(); changed(); }, { kind: 'ghost' })] : []));
      first.addEventListener('input', () => changed());
      second.addEventListener('input', () => changed());
      logoRow();
      changed();
      body.append(view, field(S.bandText, first, S.bandHint), field(S.bandSecond, second), field(S.logo, choose, o.logo && !logo ? S.logoElsewhere : undefined));
      read = () => { if (!first.value.trim() && !logo) { first.focus(); return null; } return now(); };
    } else if (kind === 'calendar') {
      const month = select(Array.from({ length: 12 }, (_, i) => { let n: string; try { n = new Intl.DateTimeFormat(language(), { month: 'long' }).format(new Date(2023, i, 1)); } catch { n = String(i + 1); } return [String(i + 1), n.charAt(0).toUpperCase() + n.slice(1)] as [string, string]; }), String(o.month), () => {}, S.builtIn.month!);
      const year = h('input', { class: 'input', type: 'number', min: 1970, max: 2200, value: String(o.year), 'aria-label': S.builtIn.year! });
      const marked = text(o.marked ?? '', S.markedDays);
      const start = select([['1', S.monday], ['0', S.sunday]], o.sunday ? '0' : '1', () => {}, S.weekStart);
      body.append(h('div', { class: 'pair' }, field(S.builtIn.month!, month), field(S.builtIn.year!, year)), field(S.markedDays, marked, S.markedHint), field(S.weekStart, start));
      read = () => { const y = Number(year.value); if (!Number.isInteger(y) || y < 1970 || y > 2200) { year.focus(); return null; } return { colour: tint, month: Number(month.value), year: y, marked: marked.value, sunday: start.value === '0' }; };
    } else if (kind === 'gantt') {
      const all: HTMLInputElement[][] = rows<Task>(o.tasks?.length ? o.tasks : starting(kind, tint).tasks!, [S.task, S.start, S.end], (t) => [text(t.name, S.task), text(t.from, S.start, 'date'), text(t.to, S.end, 'date')], () => { const last = all.at(-1)?.[2]!.value || iso(today()); const next = Date.parse(`${last}T00:00:00Z`) + 86400000; return { name: '', from: iso(next), to: iso(next + 6 * 86400000) }; });
      read = () => { for (const r of all) for (const i of r.slice(1)) if (!i.value) { i.focus(); return null; } return { colour: tint, tasks: all.map((r) => ({ name: r[0]!.value, from: r[1]!.value, to: r[2]!.value })) }; };
    } else {
      const max = kind === 'progress' ? 100 : 1e12;
      const all = rows<Row>(o.rows?.length ? o.rows : starting(kind, tint).rows!, [S.name, kind === 'progress' ? S.percent : S.value], (r) => { const n = text(String(r.value), S.value, 'number'); n.min = '0'; n.max = String(max); n.step = 'any'; return [text(r.name, S.name), n]; }, () => ({ name: '', value: 0 }));
      const unit = text(o.unit ?? '', S.unit);
      if (kind === 'bars') body.append(field(S.unit, unit, S.unitHint));
      read = () => ({ colour: tint, rows: all.map((r) => ({ name: r[0]!.value, value: Math.max(0, Math.min(max, Number(r[1]!.value) || 0)) })), ...(kind === 'bars' ? { unit: unit.value.trim() } : {}) });
    }
    const ok = () => { const r = read(); if (r) { result = r; el.close(); } };
    body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.target as HTMLElement).nodeName === 'INPUT') { e.preventDefault(); ok(); } });
    const el = sheet(NAMES[kind], [body, field(S.colour, swatch), action === S.apply && !isBand(kind) ? h('small', {}, S.componentRedraw) : null], [button(S.cancel, () => el.close(), { kind: 'ghost' }), button(action, ok, { kind: 'primary' })], { class: 'data', onclose: () => done(result) });
    body.querySelector<HTMLElement>('input, select')?.focus();
  });
}
