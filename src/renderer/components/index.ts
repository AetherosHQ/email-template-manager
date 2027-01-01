// The components a person can add to a message. Plain greys and one colour, and everything in them is invented.
// They carry no font of their own, so they take the font of the message.
// The rules they follow come from tests in Outlook:
// - Outlook for Windows draws with Word's engine: tables with widths, solid colours, and no rounded corners.
// - Dark mode changes every fill and every text colour, but no picture. Names and wording are still always text, so that anyone can edit them by typing. Only the picture header and footer, which a person picks on purpose, trade that for an exact colour.
// - Replies and forwards drop padding, margins and classes. Space comes from empty rows, empty cells and heights, and cells side by side end with spaces.
// - Accents such as numbers, arrows and squares are text. Some apps replace each picture in a reply with its file name.
// - Photos have a width and no height, so they keep their shape. The etm- classes fit everything to a narrow reading pane (see `FIT` in mime.rs).
import { band, lastLogo, type Band } from './band';
import person from './person.png';
import small from './small.png';
import wide from './wide.png';

export interface Task { name: string; from: string; to: string }
export interface Row { name: string; value: number }
/** What a component with its own window keeps in the message, so that it can be changed later. */
export interface Options { colour: string; year?: number; month?: number; marked?: string; sunday?: boolean; tasks?: Task[]; rows?: Row[]; unit?: string; text?: string; second?: string; logo?: string }
export type Editable = 'calendar' | 'gantt' | 'bars' | 'progress' | 'header' | 'footer';
interface Context { w: number; colour: string; language: string; /** The saved value of {{company_name}}. */ company: string }
export interface Component { name: string; words?: string; edit?: Editable; /** What follows a component with its own window. */ after?(c: Context): string; html(c: Context): string }

const INK = '#222222', SOFT = '#666666', LINE = '#d9d9d9', PALE = '#f3f3f3';
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colourOf = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : INK);
/** Black or white text, whichever reads better on the colour. */
const on = (fill: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16)); return r! * 0.299 + g! * 0.587 + b! * 0.114 > 150 ? INK : '#ffffff'; };

interface Look { size?: number; color?: string; bold?: boolean; italic?: boolean; align?: 'center' | 'right'; line?: number }
const look = (l: Look) => `font-size: ${l.size ?? 11}pt; color: ${l.color ?? INK};${l.bold ? ' font-weight: bold;' : ''}${l.italic ? ' font-style: italic;' : ''}${l.align ? ` text-align: ${l.align};` : ''} line-height: ${l.line ?? 1.5};`;
const p = (text: string, l: Look = {}, after = 0) => `<p style="margin: 0 0 ${after}px; ${look(l)}">${text}</p>`;
interface Cell extends Look { w?: number; h?: number; pad?: string; fill?: string; edge?: string; span?: number; middle?: boolean; cls?: string }
const td = (inner: string, c: Cell = {}) => `<td${c.cls ? ` class="etm-${c.cls}"` : ''}${c.w ? ` width="${c.w}"` : ''}${c.h ? ` height="${c.h}"` : ''}${c.span ? ` colspan="${c.span}"` : ''}${c.fill ? ` bgcolor="${c.fill}"` : ''}${c.align ? ` align="${c.align}"` : ''} valign="${c.middle ? 'middle' : 'top'}" style="${c.w ? `width: ${c.w}px; ` : ''}${c.h ? `height: ${c.h}px; ` : ''}padding: ${c.pad ?? '0'}; vertical-align: ${c.middle ? 'middle' : 'top'};${c.fill ? ` background-color: ${c.fill};` : ''}${c.edge ? ` ${c.edge};` : ''} ${look(c)}">${inner || '&nbsp;'}</td>`;
const tr = (...cells: string[]) => `<tr>${cells.join('')}</tr>`;
const table = (w: number, rows: string[], data = '') => `<table class="etm-wide" width="${w}" cellspacing="0" cellpadding="0" border="0"${data} style="width: ${w}px; border-collapse: collapse;"><tbody>${rows.join('')}</tbody></table>`;
const edge = (color: string, side = 'bottom', n = 1) => `border-${side}: ${n}px solid ${color}`;
/** Outlook's dark mode turns fills around but leaves lines as they are, so a dark line becomes a grey that shows on both. */
const rule = (c: string) => (on(c) === '#ffffff' && [1, 3, 5].every((i) => parseInt(c.slice(i, i + 2), 16) < 90) ? '#8a8a8a' : c);
const box = (color: string) => `border: 1px solid ${color}`;
/** An empty cell that keeps two cells apart. */
const empty = (w: number, cls?: string, e?: string) => td('', { w, size: 1, line: 1, cls, edge: e });
/** A low row that keeps two rows apart. */
const space = (h: number, span: number, e?: string) => tr(td('', { h, span, size: 1, line: 1, edge: e }));
/** Spaces at the end of a cell, for copies that lose the width of the cells. */
const NB = '&nbsp;&nbsp;&nbsp;';
/** The colour as text on white, when it is dark enough to read. */
const ink = (c: string) => (on(c) === '#ffffff' ? c : INK);
/** A box with a line around it. Empty rows and cells make the space inside. */
function box2(w: number, inner: string, o: { line?: string; n?: number; fill?: string; left?: string; x?: number; y?: number } = {}): string {
  const { line: l = LINE, n = 1, fill, x = 18, y = 14 } = o;
  const left = o.left ? edge(rule(o.left), 'left', 4) : edge(l, 'left', n), right = edge(l, 'right', n);
  const row = (side: string) => tr(td('', { h: y, span: 3, size: 1, line: 1, fill, edge: `${left}; ${right}; ${edge(l, side, n)}` }));
  return table(w, [row('top'), tr(td('', { w: x, size: 1, line: 1, fill, edge: left }), td(inner, { w: w - 2 * x, fill }), td('', { w: x, size: 1, line: 1, fill, edge: right })), row('bottom')]);
}
/** A coloured header or footer. Its words are text, with placeholders, and are changed by typing. */
export function textBand(w: number, fill: string, first: string, second: string, header: boolean): string {
  const color = on(fill), c = { fill, color }, gap = (h: number) => tr(td('', { ...c, h, span: 3, size: 1, line: 1 }));
  const inner = p(first, { bold: true, size: header ? 15 : 11, color, line: 1.3 }, second ? 2 : 0) + (second ? p(second, { size: header ? 10 : 9, color }) : '');
  return table(w, [gap(header ? 18 : 12), tr(td('', { ...c, w: 24, size: 1, line: 1 }), td(inner, { ...c, w: w - 48, middle: true }), td('', { ...c, w: 24, size: 1, line: 1 })), gap(header ? 18 : 12)]);
}
const split = (w: number, n: number, gap = 0) => { const one = Math.floor((w - gap * (n - 1)) / n); return Array.from({ length: n }, (_, i) => (i === n - 1 ? w - (one + gap) * (n - 1) : one)); };
const pic = (src: string, w: number, alt = 'Picture') => `<img src="${src}" width="${w}" alt="${alt}" border="0" style="display: block; width: ${w}px; max-width: 100%; height: auto;">`;
const link = (text: string, color: string) => `<a href="https://example.com" style="color: ${color}; text-decoration: underline;">${text}</a>`;
const LOW = '6px 0';
/** The title row of a table: coloured text on a coloured line, since a filled row changes colour in dark mode. */
const head = (texts: string[], widths: number[], colour: string, right = 99, side: 'right' | 'center' = 'right') => tr(...texts.map((t, i) => td(i >= right || i === texts.length - 1 ? t : t + NB, { w: widths[i], h: 32, middle: true, pad: LOW, color: ink(colour), bold: true, size: 10, align: i >= right ? side : undefined, edge: edge(rule(colour), 'bottom', 2) })));
const body = (texts: string[], widths: number[], right = 99, side: 'right' | 'center' = 'right') => tr(...texts.map((t, i) => td(i >= right || i === texts.length - 1 ? t : t + NB, { w: widths[i], h: 36, middle: true, pad: LOW, size: 10, align: i >= right ? side : undefined, edge: edge(LINE) })));
const keep = (kind: Editable, o: Options) => ` data-component="${kind}" data-options="${esc(JSON.stringify(o))}"`;

/* ── Dates. Days are counted in UTC, so that a change of the clock moves nothing. ── */
const DAY = 86400000;
const parse = (s: string) => { const t = /^\d{4}-\d\d-\d\d$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN; return Number.isNaN(t) ? null : t; };
export const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const monday = (t: number) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
export const today = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
const say = (t: number, language: string, o: Intl.DateTimeFormatOptions) => { const f = (l?: string) => new Intl.DateTimeFormat(l, { ...o, timeZone: 'UTC' }).format(t); let s: string; try { s = f(language); } catch { s = f(); } return s.charAt(0).toUpperCase() + s.slice(1); };

/** Days written as "5, 12-14". */
export function days(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.matchAll(/(\d{1,2})(?:\s*[-\u2013]\s*(\d{1,2}))?/g)) for (let d = Number(m[1]); d <= Math.min(31, Number(m[2] ?? m[1])); d++) out.add(d);
  return out;
}

function calendar(w: number, language: string, o: Options): string {
  const first = Date.UTC(o.year!, o.month! - 1, 1);
  const n = new Date(Date.UTC(o.year!, o.month!, 0)).getUTCDate();
  const lead = (new Date(first).getUTCDay() + (o.sunday ? 0 : 6)) % 7;
  const widths = split(w, 7);
  const marked = days(o.marked ?? '');
  const sunday = Date.UTC(2023, 0, 1); // a Sunday
  const rows = [tr(td(say(first, language, { month: 'long', year: 'numeric' }), { span: 7, bold: true, size: 15 })), space(8, 7),
    tr(...widths.map((x, i) => td(say(sunday + (i + (o.sunday ? 0 : 1)) * DAY, language, { weekday: 'short' }), { w: x, h: 28, middle: true, align: 'center', size: 9, color: SOFT, edge: edge(rule(o.colour), 'bottom', 2) })))];
  for (let d = 1 - lead; d <= n; d += 7) rows.push(tr(...widths.map((x, i) => { const day = d + i; const real = day > 0 && day <= n; const full = real && marked.has(day); return td(real ? String(day) : '', { w: x, h: 40, middle: true, align: 'center', size: 10, edge: box(LINE), fill: full ? o.colour : real ? undefined : PALE, color: full ? on(o.colour) : INK, bold: full }); })));
  return table(w, rows, keep('calendar', o));
}

/** Days, weeks, months or quarters, whichever fits the length of the plan. */
function gantt(w: number, language: string, o: Options): string {
  const tasks = o.tasks!.map((t) => { const a = parse(t.from), b = parse(t.to); return a === null || b === null ? null : { name: t.name, from: Math.min(a, b), to: Math.max(a, b) }; }).filter((t) => !!t).slice(0, 40);
  if (!tasks.length) tasks.push({ name: '', from: today(), to: today() });
  const from = Math.min(...tasks.map((t) => t.from)), to = Math.max(...tasks.map((t) => t.to));
  const length = (to - from) / DAY + 1;
  const unit = length <= 16 ? 'day' : (to - monday(from)) / DAY / 7 < 16 ? 'week' : length <= 540 ? 'month' : 'quarter';
  const start = new Date(from);
  const at = (i: number): number => (unit === 'day' ? from + i * DAY : unit === 'week' ? monday(from) + i * 7 * DAY : unit === 'month' ? Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1) : Date.UTC(start.getUTCFullYear(), Math.floor(start.getUTCMonth() / 3) * 3 + i * 3, 1));
  const columns: number[] = [];
  for (let i = 0; at(i) <= to && i < 24; i++) columns.push(at(i));
  const n = columns.length;
  const cw = Math.max(8, Math.min(60, Math.floor((w * 0.7) / n)));
  const nameW = w - cw * n;
  const big = (t: number) => (unit === 'day' || unit === 'week' ? say(t, language, { month: 'short' }) : String(new Date(t).getUTCFullYear()));
  const little = (t: number) => (unit === 'day' || unit === 'week' ? String(new Date(t).getUTCDate()) : unit === 'month' ? say(t, language, { month: cw < 24 ? 'narrow' : 'short' }) : `Q${new Date(t).getUTCMonth() / 3 + 1}`);
  const groups: [string, number][] = [];
  for (const c of columns) { const g = groups.at(-1); if (g && g[0] === big(c)) g[1]++; else groups.push([big(c), 1]); }
  const date = (t: number) => say(t, language, { day: 'numeric', month: 'short' });
  const rows = [tr(empty(nameW), ...groups.map(([t, k]) => td(t, { span: k, pad: '0 0 2px 4px', size: 9, bold: true, color: SOFT, edge: edge(LINE, 'left') }))),
    tr(td('', { w: nameW, size: 8, edge: edge(rule(o.colour), 'bottom', 2) }), ...columns.map((c) => td(little(c), { w: cw, pad: '0 0 4px', size: 8, color: SOFT, align: 'center', edge: edge(rule(o.colour), 'bottom', 2) })))];
  for (const t of tasks) rows.push(space(6, n + 1), tr(td(`${esc(t.name)}<br><span style="font-size: 8.5pt; color: ${SOFT};">${date(t.from)} \u2013 ${date(t.to)}</span>${NB}`, { w: nameW, size: 10, line: 1.3 }),
    ...columns.map((c, i) => td('', { w: cw, size: 8, fill: c <= t.to && at(i + 1) > t.from ? o.colour : PALE }))));
  return table(w, rows, keep('gantt', o));
}

const number = (v: unknown, max = 1e12) => Math.max(0, Math.min(max, Number(v) || 0));
const strip = (w: number, part: number, colour: string, h: number, rest = '#e9e9e9') => { const full = Math.round(w * Math.max(0, Math.min(1, part))); return table(w, [tr(...(full ? [td('', { w: full, h, fill: colour, size: 1, line: 1 })] : []), ...(full < w ? [td('', { w: w - full, h, fill: rest || undefined, size: 1, line: 1 })] : []))]); };
function progress(w: number, o: Options): string {
  const a = Math.round(w * 0.32), c = 56, b = w - a - c;
  return table(w, o.rows!.slice(0, 40).map((r) => { const v = number(r.value, 100); return tr(td(esc(r.name) + NB, { w: a, h: 36, pad: LOW, size: 10.5, edge: edge(LINE), middle: true }), td(strip(b, v / 100, o.colour, 10), { w: b, edge: edge(LINE), middle: true }), td(`${v}%`, { w: c, size: 10, align: 'right', bold: true, edge: edge(LINE), middle: true })); }), keep('progress', o));
}
function bars(w: number, language: string, o: Options): string {
  const a = Math.round(w * 0.24), c = 96, b = w - a - c;
  const rows = o.rows!.slice(0, 40), top = Math.max(...rows.map((r) => number(r.value)), 1);
  const show = (v: number) => { try { return v.toLocaleString(language); } catch { return String(v); } };
  return table(w, rows.map((r) => { const v = number(r.value);
    return tr(td(esc(r.name) + NB, { w: a, h: 28, size: 10, middle: true }), td(strip(b, v / top, o.colour, 20, ''), { w: b, h: 28, middle: true, edge: edge(LINE, 'left') }), td(`&nbsp;&nbsp;${show(v)}${o.unit ? ` ${esc(o.unit)}` : ''}`, { w: c, size: 10, bold: true, middle: true })); }), keep('bars', o));
}

/** What an editable component starts with. */
export function starting(kind: Editable, colour: string): Options {
  const now = new Date();
  if (kind === 'calendar') return { colour, year: now.getFullYear(), month: now.getMonth() + 1, marked: '12, 18-20', sunday: false };
  if (kind === 'gantt') { const s = monday(today()) + 7 * DAY; const t = (name: string, a: number, b: number) => ({ name, from: iso(s + a * DAY), to: iso(s + b * DAY) }); return { colour, tasks: [t('Research', 0, 11), t('Design', 7, 25), t('Production', 21, 46), t('Launch', 49, 53)] }; }
  if (kind === 'header' || kind === 'footer') return { colour, text: '', second: '', logo: '' };
  if (kind === 'progress') return { colour, rows: [{ name: 'Design', value: 100 }, { name: 'Development', value: 65 }, { name: 'Texts', value: 30 }] };
  return { colour, unit: '', rows: [{ name: 'North', value: 420 }, { name: 'Centre', value: 310 }, { name: 'South', value: 180 }] };
}
/** Draw an editable component. The options may come from a file someone else wrote, so every one is checked. */
export function build(kind: Editable, w: number, language: string, raw: Options): string {
  const first = starting(kind, colourOf(raw.colour));
  const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
  const list = <T>(v: unknown, f: (x: Record<string, unknown>) => T): T[] => (Array.isArray(v) ? v.slice(0, 40).map((x) => f(Object(x))) : []);
  const whole = (v: unknown, a: number, b: number, or: number) => (Number.isInteger(v) && (v as number) >= a && (v as number) <= b ? (v as number) : or);
  const o: Options = kind === 'calendar' ? { colour: first.colour, year: whole(raw.year, 1970, 2200, first.year!), month: whole(raw.month, 1, 12, first.month!), marked: text(raw.marked), sunday: raw.sunday === true }
    : kind === 'gantt' ? { colour: first.colour, tasks: list(raw.tasks, (t) => ({ name: text(t.name), from: text(t.from, 10), to: text(t.to, 10) })) }
    : { colour: first.colour, rows: list(raw.rows, (r) => ({ name: text(r.name), value: number(r.value) })), ...(kind === 'bars' ? { unit: text(raw.unit, 20) } : {}) };
  if (kind === 'header' || kind === 'footer') { const b: Band = { colour: first.colour, text: text(raw.text, 80), second: text(raw.second, 120), logo: text(raw.logo, 40) }; return band(kind, w, on(b.colour), b, keep(kind, b)); }
  return kind === 'calendar' ? calendar(w, language, o) : kind === 'gantt' ? gantt(w, language, o) : kind === 'progress' ? progress(w, o) : bars(w, language, o);
}
const editable = (name: string, edit: Editable, words: string): Component => ({ name, edit, words, html: (c) => build(edit, c.w, c.language, starting(edit, c.colour)) });

/* ── The list ── */
const LEGAL = 'VAT {{vat_number}}. This message is meant only for the person it is addressed to.';
const label = (t: string, color = SOFT) => p(t, { size: 8.5, color }, 2);
const column = (title: string, text: string, w: number) => td(p(title, { bold: true, size: 12 }, 4) + p(text, { size: 10.5, color: SOFT }), { w, cls: 'stack' });
const side = (w: number, n: number, gap: number, one: (w: number, i: number) => string) => tr(...split(w, n, gap).flatMap((x, i) => (i ? [empty(gap, 'gap'), one(x, i)] : [one(x, i)])));

export const GROUPS: { name: string; items: Component[] }[] = [
  { name: 'Layout', items: [
    { name: 'Header', words: 'band top brand colour text company', html: ({ w, colour }) => textBand(w, colour, '{{company_name}}', 'A short line about this message', true) },
    { name: 'Simple header', words: 'text top company date', html: ({ w, colour }) => { const a = Math.round(w * 0.6); return table(w, [space(8, 2), tr(td(`{{company_name}}${NB}`, { w: a, bold: true, size: 15, color: ink(colour), middle: true }), td('{{month}} {{year}}', { w: w - a, size: 9.5, color: SOFT, align: 'right', middle: true })), space(12, 2, edge(rule(colour), 'bottom', 2))]); } },
    { name: 'Picture header', edit: 'header', words: 'band logo top brand colour exact dark mode image', html: ({ w, colour, company }) => build('header', w, '', { colour, text: company || 'Your company', second: '', logo: lastLogo() }) },
    { name: 'Issue line', words: 'date number meta', html: ({ w }) => { const a = Math.round(w * 0.6); return table(w, [tr(td(`Course for members${NB}`, { w: a, h: 36, middle: true, size: 9, edge: edge(LINE) }), td('No. 1 &middot; {{today}}', { w: w - a, h: 36, middle: true, size: 9, color: SOFT, align: 'right', edge: edge(LINE) }))]); } },
    { name: 'Wide picture', words: 'image photo hero banner', html: ({ w }) => table(w, [tr(td(pic(wide, w), { w }))]) },
    { name: 'Section title', words: 'heading number', html: ({ w, colour }) => table(w, [tr(td(`01${NB}`, { w: 36, color: ink(colour), bold: true, size: 10, middle: true }), td('Announcement', { w: w - 36, size: 9, color: SOFT, middle: true })), space(6, 2), tr(td(p('A clear title for this section', { size: 20, bold: true, line: 1.25 }), { w, span: 2 }))]) },
    { name: 'Two columns', words: 'text side by side', html: ({ w }) => table(w, [side(w, 2, 24, (x, i) => column(['First topic', 'Second topic'][i]!, ['Two or three sentences about the first topic.', 'Two or three sentences about the second topic.'][i]!, x))]) },
    { name: 'Three columns', words: 'text side by side', html: ({ w }) => table(w, [side(w, 3, 18, (x, i) => column(['First', 'Second', 'Third'][i]!, 'A short text about this point.', x))]) },
    { name: 'Two pictures', words: 'image photo gallery', html: ({ w }) => table(w, [side(w, 2, 16, (x, i) => td(pic(small, x) + p(['First caption', 'Second caption'][i]!, { size: 9.5, color: SOFT, line: 2 }), { w: x, cls: 'stack' }))]) },
    { name: 'Divider', words: 'line separator rule', html: ({ w }) => table(w, [space(12, 1, edge(LINE)), space(12, 1)]) },
  ] },
  { name: 'Content', items: [
    { name: 'Opening text', words: 'lead paragraph intro', html: ({ w }) => table(w, [tr(td(p('A short opening gives the point of the message in one or two sentences.', { size: 14, line: 1.45 }), { w })), space(12, 1), tr(td(p('The next paragraph adds the details. Say what happens, when it happens and what the reader should do.'), { w }))]) },
    { name: 'Button', words: 'call to action link', html: ({ colour }) => `<table cellspacing="0" cellpadding="0" border="0" style="border-collapse: collapse;"><tbody>${tr(td(`<a href="https://example.com" style="color: ${on(colour)}; text-decoration: none;">${NB}${NB}Reserve a seat${NB}${NB}</a>`, { h: 42, fill: colour, color: on(colour), bold: true, align: 'center', middle: true }), td(`${NB}${NB}${link('Read the programme', INK)}`, { h: 42, middle: true }))}</tbody></table>` },
    { name: 'Key facts', words: 'date place deadline box', html: ({ w, colour }) => { const c = split(w - 36, 3); return box2(w, table(w - 36, [tr(...[['Date', '12 March'], ['Seats', '24'], ['Reply by', '1 March']].map(([a, b], i) => td(label(a!) + p(b! + (i < 2 ? NB : ''), { size: 13, bold: true }), { w: c[i] })))]), { left: colour }); } },
    { name: 'Steps', words: 'numbers phases method', html: ({ w, colour }) => table(w, ['First step', 'Second step', 'Third step'].flatMap((t, i) => [...(i ? [space(14, 2)] : []), tr(td(`${i + 1}${NB}`, { w: 40, color: ink(colour), bold: true, size: 20, line: 1.2 }), td(p(t, { bold: true, size: 11.5 }, 2) + p('One sentence that says what happens here.', { size: 10.5, color: SOFT }), { w: w - 40 }))])) },
    { name: 'Figures', words: 'numbers statistics kpi', html: ({ w, colour }) => { const c = split(w, 3, 16); const text = [['86%', 'of customers would choose us again'], ['3', 'new services this year'], ['12', 'weeks from start to finish']]; const row = (f: (i: number) => string) => tr(...c.flatMap((_, i) => (i ? [empty(16), f(i)] : [f(i)]))); return table(w, [row((i) => td('', { w: c[i], h: 12, size: 1, line: 1, edge: edge(rule(colour), 'top', 2) })), row((i) => td(p(text[i]![0]! + NB, { size: 24, bold: true, line: 1.2 }, 4) + p(text[i]![1]!, { size: 9.5, color: SOFT }), { w: c[i] }))]); } },
    { name: 'Quote', words: 'testimonial citation', html: ({ w, colour }) => table(w, [tr(td('\u201c&nbsp;', { w: 40, size: 40, bold: true, color: ink(colour), line: 1 }), td(p('They understood the problem in one meeting and solved it in a month.\u201d', { size: 15, italic: true, line: 1.4 }), { w: w - 40 })), space(8, 2), tr(empty(40), td('Anna Example, Example Ltd', { w: w - 40, size: 9.5, color: SOFT }))]) },
    { name: 'Details', words: 'list table label value place time', html: ({ w, colour }) => { const a = Math.round(w * 0.26); return table(w, [['Place', 'Studio, second floor'], ['Time', '9:30 to 17:30'], ['Format', 'In person, 24 seats'], ['Language', 'English']].map(([x, y], i) => { const e = `${edge(LINE)}${i ? '' : `; ${edge(rule(colour), 'top', 2)}`}`; return tr(td(x! + NB, { w: a, h: 38, middle: true, pad: LOW, size: 9.5, color: SOFT, edge: e }), td(y!, { w: w - a, h: 38, middle: true, pad: LOW, size: 10.5, edge: e })); })); } },
    { name: 'Bullet list', words: 'points squares', html: ({ w, colour }) => table(w, ['First point, in a few words', 'Second point, in a few words', 'Third point, in a few words'].map((t) => tr(td(`&#9632;${NB}`, { w: 24, h: 28, size: 8, color: ink(colour), line: 1.9 }), td(t, { w: w - 24, h: 28 })))) },
    { name: 'Note', words: 'box notice callout info', html: ({ w }) => box2(w, p('Note', { size: 9, bold: true }, 4) + p('Use this box for a practical detail or a reminder. Two or three lines are enough.', { size: 10.5, color: SOFT }), { fill: PALE }) },
    { name: 'Picture and text', words: 'image card article insight', html: ({ w, colour }) => { const a = Math.round(w * 0.38); return table(w, [tr(td(pic(small, a), { w: a, cls: 'stack' }), empty(20, 'gap'), td(p('Read the latest article', { bold: true, size: 13 }, 4) + p('One sentence that tells the reader why it is worth their time.', { size: 10.5, color: SOFT }, 8) + p(link('Read the article &rarr;', ink(colour)), { size: 10.5 }), { w: w - a - 20, cls: 'stack' }))]); } },
    { name: 'Two options', words: 'prices packages offer choice', html: ({ w, colour }) => { const one = (x: number, n: string, price: string, items: string[], main: boolean) => td(box2(x, p(n, { bold: true, size: 11, color: main ? ink(colour) : INK }, 2) + p(price, { size: 20, bold: true, line: 1.3 }, 8) + items.map((t) => p(t, { size: 10, color: SOFT }, 3)).join(''), main ? { line: rule(colour), n: 2 } : {}), { w: x, cls: 'stack' }); return table(w, [side(w, 2, 16, (x, i) => (i ? one(x, 'Complete', '€ 790', ['Up to 20 pages', 'Ready in 8 weeks'], true) : one(x, 'Essential', '€ 480', ['Up to 8 pages', 'Ready in 5 weeks'], false)))]); } },
    { name: 'Questions', words: 'faq answers', html: ({ w }) => table(w, [['How do I change my booking?', 'Reply to this message and we will move it.'], ['Can I bring a colleague?', 'Yes, tell us the name by the day before.']].flatMap(([a, b]) => [space(12, 1), tr(td(p(a!, { bold: true }, 3) + p(b!, { size: 10.5, color: SOFT }), { w })), space(12, 1, edge(LINE))])) },
    { name: 'People', words: 'team speakers photo contacts', html: ({ w }) => { const names = [['Anna Example', 'Design'], ['Marco Example', 'Development'], ['Linh Example', 'Support']]; const c = split(w, 3, 16); return table(w, [tr(...c.flatMap((x, i) => { const one = td(`<p align="center" style="margin: 0 0 8px; text-align: center;"><img src="${person}" width="84" height="84" alt="Portrait" border="0"></p>` + p(names[i]![0]!, { bold: true, align: 'center', size: 10.5 }, 1) + p(names[i]![1]!, { align: 'center', size: 9.5, color: SOFT }), { w: x, align: 'center' }); return i ? [empty(16), one] : [one]; }))]); } },
  ] },
  { name: 'Planning and data', items: [
    editable('Gantt', 'gantt', 'plan schedule project chart tasks'),
    editable('Calendar', 'calendar', 'month dates days'),
    { name: 'Week plan', words: 'schedule timetable days', html: ({ w, colour, language }) => { const c = split(w, 5); const d = (i: number) => say(Date.UTC(2023, 0, 2) + i * DAY, language, { weekday: w < 420 ? 'short' : 'long' }); return table(w, [tr(...c.map((x, i) => td(d(i), { w: x, h: 32, middle: true, align: 'center', color: ink(colour), bold: true, size: 9.5, edge: edge(rule(colour), 'bottom', 2) }))), ...[['Kick-off', '', 'Workshop', '', 'Review'], ['', 'Calls', '', 'Calls', '']].map((r) => tr(...r.map((t, i) => td(t, { w: c[i], h: 44, middle: true, align: 'center', size: 10, edge: box(LINE) }))))]); } },
    { name: 'Timeline', words: 'history dates milestones', html: ({ w, colour }) => { const a = Math.round(w * 0.2), b = 18, e = edge(rule(colour), 'left', 3); return table(w, [['March', 'The work begins', 'We agree on the goals and the dates.'], ['May', 'First version', 'You try it with five customers.'], ['July', 'Launch', 'Open to everyone.']].flatMap(([x, y, z], i) => [...(i ? [tr(td('', { w: a, h: 16, size: 1, line: 1 }), td('', { w: b, h: 16, size: 1, line: 1, edge: e }), empty(w - a - b))] : []), tr(td(x! + NB, { w: a, bold: true, size: 10.5, color: ink(colour) }), empty(b, undefined, e), td(p(y!, { bold: true }, 2) + p(z!, { size: 10, color: SOFT }), { w: w - a - b }))])); } },
    { name: 'Agenda', words: 'programme meeting times', html: ({ w, colour }) => { const a = 70, c = Math.round(w * 0.24), x = [a, w - a - c, c]; return table(w, [head(['Time', 'Topic', 'Who'], x, colour), ...[['9:30', 'Welcome and coffee', 'Everyone'], ['10:00', 'Results of the year', 'Anna'], ['11:00', 'Plans and questions', 'Marco']].map((r) => body(r, x))]); } },
    editable('Progress', 'progress', 'bars percent status'),
    editable('Bar chart', 'bars', 'graph diagram figures'),
    { name: 'Status table', words: 'traffic light project', html: ({ w, colour }) => { const c = [Math.round(w * 0.42), Math.round(w * 0.28)]; c.push(w - c[0]! - c[1]!); return table(w, [head(['Topic', 'Who', 'Status'], c, colour), ...[['Website', 'Anna', 'Finished', '#1c7a3c'], ['Brochure', 'Marco', 'In progress', '#9a6700'], ['Translations', 'Linh', 'Late', '#b3261e']].map(([a, b, t, k]) => body([a!, b!, `<span style="color: ${k}; font-weight: bold;">&#9632;&nbsp; ${t}</span>`], c))]); } },
    { name: 'Price table', words: 'invoice quote items total', html: ({ w, colour }) => { const c = [0, Math.round(w * 0.16), Math.round(w * 0.2), Math.round(w * 0.22)]; c[0] = w - c[1]! - c[2]! - c[3]!; return table(w, [head(['Description', 'Qty', 'Price', 'Amount'], c, colour, 1), body(['Design', '3', '€ 400', '€ 1,200'], c, 1), body(['Development', '5', '€ 450', '€ 2,250'], c, 1), tr(td(`Total${NB}`, { span: 3, h: 40, middle: true, bold: true, align: 'right' }), td('€ 3,450', { w: c[3], h: 40, middle: true, bold: true, align: 'right' }))]); } },
    { name: 'Comparison', words: 'table features yes no', html: ({ w, colour }) => { const q = Math.round(w * 0.25), c = [w - 2 * q, q, q]; return table(w, [head(['Service', 'Essential', 'Complete'], c, colour, 1, 'center'), ...[['Support by email', '&#10003;', '&#10003;'], ['Support by phone', '\u2013', '&#10003;'], ['People included', '2', '10']].map((r) => body(r, c, 1, 'center'))]); } },
    { name: 'Checklist', words: 'tasks to do', html: ({ w, colour }) => table(w, [['&#10003;', 'Choose the date'], ['&#9633;', 'Send the invitations'], ['&#9633;', 'Prepare the room']].map(([a, b]) => tr(td(a! + NB, { w: 30, h: 30, middle: true, size: 12, bold: true, color: ink(colour) }), td(b!, { w: w - 30, h: 30, middle: true })))) },
    { name: 'Rating', words: 'survey feedback score scale', html: ({ w, colour }) => { const c = split(w, 5); return table(w, [tr(td('How was your experience with us?', { span: 5, bold: true, size: 12 })), space(8, 5), tr(...c.map((x, i) => td(`<a href="https://example.com" style="color: ${INK}; text-decoration: none;">${i + 1}</a>`, { w: x, h: 44, middle: true, align: 'center', bold: true, size: 12, edge: `${box(LINE)}; ${edge(rule(colour), 'bottom', 2)}` }))), tr(td(`Poor${NB}`, { span: 2, h: 26, middle: true, size: 9, color: SOFT }), td('Excellent', { span: 3, h: 26, middle: true, size: 9, color: SOFT, align: 'right' }))]); } },
  ] },
  { name: 'Closing', items: [
    { name: 'Signature', words: 'sender contact regards', html: ({ w }) => { const a = Math.round(w * 0.5); return table(w, [space(16, 2, edge(LINE, 'top')), tr(td(p('Kind regards,', { size: 10.5, color: SOFT }, 4) + p('{{sender_name}}', { bold: true, size: 13 }, 1) + p('{{company_name}}', { size: 10, color: SOFT }), { w: a, cls: 'stack' }), td(p('{{phone}}', { size: 10 }, 3) + p('name@example.com', { size: 10 }, 3) + p(link('example.com', INK), { size: 10 }), { w: w - a, cls: 'stack' }))]); } },
    { name: 'Footer', words: 'legal vat unsubscribe band bottom brand colour text', html: ({ w, colour }) => textBand(w, colour, '{{company_name}}', LEGAL, false) },
    { name: 'Simple footer', words: 'legal vat text bottom', html: ({ w, colour }) => table(w, [space(12, 1, edge(rule(colour), 'top', 2)), tr(td('{{company_name}}', { w, size: 9.5, bold: true, color: ink(colour) })), space(4, 1), tr(td(LEGAL, { w, size: 8.5, color: SOFT }))]) },
    { name: 'Picture footer', edit: 'footer', words: 'legal vat unsubscribe band bottom brand colour exact dark mode image', after: ({ w }) => table(w, [space(12, 1), tr(td(LEGAL, { w, size: 8.5, color: SOFT }))]), html(c) { return build('footer', c.w, '', { colour: c.colour, text: c.company || 'Your company', second: '', logo: '' }) + this.after!(c); } },
  ] },
];
