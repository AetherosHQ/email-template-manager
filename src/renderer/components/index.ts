// The components a person can add to a message. Plain greys and one colour, and everything in them is invented.
// They carry no font of their own, so they take the font of the message.
// Outlook for Windows draws with Word's engine: tables with widths, solid colours, and no rounded corners.
import person from './person.png';
import small from './small.png';
import wide from './wide.png';

export interface Task { name: string; from: string; to: string }
export interface Row { name: string; value: number }
/** What a component with its own window keeps in the message, so that it can be changed later. */
export interface Options { colour: string; year?: number; month?: number; marked?: string; sunday?: boolean; tasks?: Task[]; rows?: Row[]; unit?: string }
export type Editable = 'calendar' | 'gantt' | 'bars' | 'progress';
interface Context { w: number; colour: string; language: string }
export interface Component { name: string; words?: string; edit?: Editable; html(c: Context): string }

const INK = '#222222', SOFT = '#666666', LINE = '#d9d9d9', PALE = '#f3f3f3';
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colourOf = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : INK);
/** Black or white text, whichever reads better on the colour. */
const on = (fill: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16)); return r! * 0.299 + g! * 0.587 + b! * 0.114 > 150 ? INK : '#ffffff'; };

interface Look { size?: number; color?: string; bold?: boolean; italic?: boolean; align?: 'center' | 'right'; line?: number }
const look = (l: Look) => `font-size: ${l.size ?? 11}pt; color: ${l.color ?? INK};${l.bold ? ' font-weight: bold;' : ''}${l.italic ? ' font-style: italic;' : ''}${l.align ? ` text-align: ${l.align};` : ''} line-height: ${l.line ?? 1.5};`;
const p = (text: string, l: Look = {}, after = 0) => `<p style="margin: 0 0 ${after}px; ${look(l)}">${text}</p>`;
interface Cell extends Look { w?: number; h?: number; pad?: string; fill?: string; edge?: string; span?: number; middle?: boolean }
const td = (inner: string, c: Cell = {}) => `<td${c.w ? ` width="${c.w}"` : ''}${c.h ? ` height="${c.h}"` : ''}${c.span ? ` colspan="${c.span}"` : ''}${c.fill ? ` bgcolor="${c.fill}"` : ''}${c.align ? ` align="${c.align}"` : ''} valign="${c.middle ? 'middle' : 'top'}" style="${c.w ? `width: ${c.w}px; ` : ''}${c.h ? `height: ${c.h}px; ` : ''}padding: ${c.pad ?? '0'}; vertical-align: ${c.middle ? 'middle' : 'top'};${c.fill ? ` background-color: ${c.fill};` : ''}${c.edge ? ` ${c.edge};` : ''} ${look(c)}">${inner || '&nbsp;'}</td>`;
const tr = (...cells: string[]) => `<tr>${cells.join('')}</tr>`;
const table = (w: number, rows: string[], data = '') => `<table width="${w}" cellspacing="0" cellpadding="0" border="0"${data} style="width: ${w}px; border-collapse: collapse;"><tbody>${rows.join('')}</tbody></table>`;
const edge = (color: string, side = 'bottom', n = 1) => `border-${side}: ${n}px solid ${color}`;
/** Outlook's dark mode turns fills around but leaves lines as they are, so a dark line becomes a grey that shows on both. */
const rule = (c: string) => (on(c) === '#ffffff' && [1, 3, 5].every((i) => parseInt(c.slice(i, i + 2), 16) < 90) ? '#8a8a8a' : c);
const box = (color: string) => `border: 1px solid ${color}`;
const empty = (w: number) => td('', { w, size: 1, line: 1 });
/** A low row that keeps two rows apart. */
const space = (h: number, span: number) => tr(td('', { h, span, size: 1, line: 1 }));
const split = (w: number, n: number, gap = 0) => { const one = Math.floor((w - gap * (n - 1)) / n); return Array.from({ length: n }, (_, i) => (i === n - 1 ? w - (one + gap) * (n - 1) : one)); };
const img = (src: string, w: number, h: number, alt: string) => `<img src="${src}" width="${w}" height="${Math.round(h)}" alt="${alt}" border="0" style="display: block;">`;
const link = (text: string, color: string) => `<a href="https://example.com" style="color: ${color}; text-decoration: underline;">${text}</a>`;
const head = (texts: string[], widths: number[], colour: string, right = 99) => tr(...texts.map((t, i) => td(t, { w: widths[i], pad: '8px 10px', fill: colour, color: on(colour), bold: true, size: 10, align: i >= right ? 'right' : undefined })));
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
  const rows = [tr(td(say(first, language, { month: 'long', year: 'numeric' }), { span: 7, pad: '0 0 10px', bold: true, size: 15 })),
    tr(...widths.map((x, i) => td(say(sunday + (i + (o.sunday ? 0 : 1)) * DAY, language, { weekday: 'short' }), { w: x, pad: '6px 8px', size: 9, color: SOFT, edge: edge(rule(o.colour), 'bottom', 2) })))];
  for (let d = 1 - lead; d <= n; d += 7) rows.push(tr(...widths.map((x, i) => { const day = d + i; const real = day > 0 && day <= n; const full = real && marked.has(day); return td(real ? String(day) : '', { w: x, h: 40, pad: '6px 8px', size: 10, edge: box(LINE), fill: full ? o.colour : real ? undefined : PALE, color: full ? on(o.colour) : INK, bold: full }); })));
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
  for (const t of tasks) rows.push(space(6, n + 1), tr(td(`${esc(t.name)}<br><span style="font-size: 8.5pt; color: ${SOFT};">${date(t.from)} \u2013 ${date(t.to)}</span>`, { w: nameW, pad: '0 8px 0 0', size: 10, line: 1.3 }),
    ...columns.map((c, i) => td('', { w: cw, size: 8, fill: c <= t.to && at(i + 1) > t.from ? o.colour : PALE }))));
  return table(w, rows, keep('gantt', o));
}

const number = (v: unknown, max = 1e12) => Math.max(0, Math.min(max, Number(v) || 0));
const strip = (w: number, part: number, colour: string, h: number) => { const full = Math.round(w * Math.max(0, Math.min(1, part))); return table(w, [tr(...(full ? [td('', { w: full, h, fill: colour, size: 1, line: 1 })] : []), ...(full < w ? [td('', { w: w - full, h, fill: '#e9e9e9', size: 1, line: 1 })] : []))]); };
function progress(w: number, o: Options): string {
  const a = Math.round(w * 0.32), c = 56, b = w - a - c;
  return table(w, o.rows!.slice(0, 40).map((r) => { const v = number(r.value, 100); return tr(td(esc(r.name), { w: a, pad: '9px 8px 9px 0', size: 10.5, edge: edge(LINE), middle: true }), td(strip(b, v / 100, o.colour, 10), { w: b, pad: '9px 0', edge: edge(LINE), middle: true }), td(`${v}%`, { w: c, pad: '9px 0', size: 10, align: 'right', bold: true, edge: edge(LINE), middle: true })); }), keep('progress', o));
}
function bars(w: number, language: string, o: Options): string {
  const a = Math.round(w * 0.24), c = 96, b = w - a - c;
  const rows = o.rows!.slice(0, 40), top = Math.max(...rows.map((r) => number(r.value)), 1);
  const show = (v: number) => { try { return v.toLocaleString(language); } catch { return String(v); } };
  return table(w, rows.map((r) => { const v = number(r.value), full = Math.round((b * v) / top);
    return tr(td(esc(r.name), { w: a, pad: '4px 8px 4px 0', size: 10, middle: true }), td(table(Math.max(1, full), [tr(td('', { w: Math.max(1, full), h: 20, fill: o.colour, size: 1, line: 1 }))]), { w: b, pad: '4px 0', middle: true, edge: edge(LINE, 'left') }), td(`${show(v)}${o.unit ? ` ${esc(o.unit)}` : ''}`, { w: c, pad: '4px 0 4px 8px', size: 10, bold: true, middle: true })); }), keep('bars', o));
}

/** What an editable component starts with. */
export function starting(kind: Editable, colour: string): Options {
  const now = new Date();
  if (kind === 'calendar') return { colour, year: now.getFullYear(), month: now.getMonth() + 1, marked: '12, 18-20', sunday: false };
  if (kind === 'gantt') { const s = monday(today()) + 7 * DAY; const t = (name: string, a: number, b: number) => ({ name, from: iso(s + a * DAY), to: iso(s + b * DAY) }); return { colour, tasks: [t('Research', 0, 11), t('Design', 7, 25), t('Production', 21, 46), t('Launch', 49, 53)] }; }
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
  return kind === 'calendar' ? calendar(w, language, o) : kind === 'gantt' ? gantt(w, language, o) : kind === 'progress' ? progress(w, o) : bars(w, language, o);
}
const editable = (name: string, edit: Editable, words: string): Component => ({ name, edit, words, html: (c) => build(edit, c.w, c.language, starting(edit, c.colour)) });

/* ── The list ── */
const label = (t: string, color = SOFT) => p(t, { size: 8.5, color }, 2);
const rowsOf = (w: number, widths: number[], rows: string[][], colour: string, titles: string[], right = 99) => table(w, [head(titles, widths, colour, right), ...rows.map((r) => tr(...r.map((t, i) => td(t, { w: widths[i], pad: '9px 10px', size: 10, edge: edge(LINE), align: i >= right ? 'right' : undefined }))))]);
const column = (title: string, text: string, w: number) => td(p(title, { bold: true, size: 12 }, 4) + p(text, { size: 10.5, color: SOFT }), { w });

export const GROUPS: { name: string; items: Component[] }[] = [
  { name: 'Layout', items: [
    { name: 'Header', words: 'band logo top', html: ({ w, colour }) => table(w, [tr(td('{{company_name}}', { w: Math.round(w * 0.6), pad: '18px 24px', fill: colour, color: on(colour), bold: true, size: 14, middle: true }), td('{{month}} {{year}}', { w: w - Math.round(w * 0.6), pad: '18px 24px', fill: colour, color: on(colour), size: 9.5, align: 'right', middle: true }))]) },
    { name: 'Issue line', words: 'date number meta', html: ({ w }) => table(w, [tr(td('Course for members', { w: Math.round(w * 0.6), pad: '10px 0', size: 9, edge: edge(LINE) }), td('No. 1 &middot; {{today}}', { w: w - Math.round(w * 0.6), pad: '10px 0', size: 9, color: SOFT, align: 'right', edge: edge(LINE) }))]) },
    { name: 'Wide picture', words: 'image photo hero banner', html: ({ w }) => table(w, [tr(td(img(wide, w, w * 0.4, 'Describe your picture'), { w }))]) },
    { name: 'Section title', words: 'heading number', html: ({ w, colour }) => table(w, [tr(td('01', { w: 30, pad: '3px 0', fill: colour, color: on(colour), bold: true, size: 9, align: 'center', middle: true }), td('Announcement', { w: w - 30, pad: '3px 10px', size: 9, color: SOFT, middle: true }))]) + p('A clear title for this section', { size: 20, bold: true, line: 1.25 }).replace('margin: 0', 'margin: 10px') },
    { name: 'Two columns', words: 'text side by side', html: ({ w }) => { const c = split(w, 2, 24); return table(w, [tr(column('First topic', 'Two or three sentences about the first topic.', c[0]!), empty(24), column('Second topic', 'Two or three sentences about the second topic.', c[1]!))]); } },
    { name: 'Three columns', words: 'text side by side', html: ({ w }) => { const c = split(w, 3, 18); return table(w, [tr(column('First', 'A short text about this point.', c[0]!), empty(18), column('Second', 'A short text about this point.', c[1]!), empty(18), column('Third', 'A short text about this point.', c[2]!))]); } },
    { name: 'Two pictures', words: 'image photo gallery', html: ({ w }) => { const c = split(w, 2, 16); const one = (x: number, t: string) => td(img(small, x, (x * 2) / 3, 'Describe your picture') + p(t, { size: 9.5, color: SOFT }).replace('margin: 0', 'margin: 6px'), { w: x }); return table(w, [tr(one(c[0]!, 'First caption'), empty(16), one(c[1]!, 'Second caption'))]); } },
    { name: 'Divider', words: 'line separator rule', html: ({ w }) => table(w, [tr(td('', { w, h: 12, size: 1, line: 1, edge: edge(LINE) })), space(12, 1)]) },
  ] },
  { name: 'Content', items: [
    { name: 'Opening text', words: 'lead paragraph intro', html: () => p('A short opening gives the point of the message in one or two sentences.', { size: 14, line: 1.45 }, 12) + p('The next paragraph adds the details. Say what happens, when it happens and what the reader should do.') },
    { name: 'Button', words: 'call to action link', html: ({ colour }) => `<table cellspacing="0" cellpadding="0" border="0" style="border-collapse: collapse;"><tbody>${tr(td(`<a href="https://example.com" style="color: ${on(colour)}; text-decoration: none;">Reserve a seat</a>`, { pad: '11px 22px', fill: colour, color: on(colour), bold: true, align: 'center' }), td(link('Read the programme', INK), { pad: '11px 20px', middle: true }))}</tbody></table>` },
    { name: 'Key facts', words: 'date place deadline box', html: ({ w, colour }) => { const c = split(w - 4, 3); const one = (a: string, b: string, i: number) => td(label(a) + p(b, { size: 13, bold: true }), { w: c[i], pad: '14px 16px', edge: `${edge(LINE, 'top')}; ${edge(LINE)}${i === 2 ? `; ${edge(LINE, 'right')}` : ''}` }); return table(w, [tr(td('', { w: 4, fill: colour, size: 1, line: 1 }), one('Date', '12 March', 0), one('Seats', '24', 1), one('Reply by', '1 March', 2))]); } },
    { name: 'Steps', words: 'numbers phases method', html: ({ w, colour }) => { const one = (n: string, a: string, b: string, last = false) => [tr(td(table(32, [tr(td(n, { w: 32, h: 32, fill: colour, color: on(colour), bold: true, size: 10, align: 'center', middle: true }))]), { w: 46 }), td(p(a, { bold: true, size: 11.5 }, 2) + p(b, { size: 10.5, color: SOFT }), { w: w - 46 })), ...(last ? [] : [space(14, 2)])]; return table(w, [...one('1', 'First step', 'One sentence that says what happens here.'), ...one('2', 'Second step', 'One sentence that says what happens here.'), ...one('3', 'Third step', 'One sentence that says what happens here.', true)]); } },
    { name: 'Figures', words: 'numbers statistics kpi', html: ({ w }) => { const c = split(w, 3); const one = (a: string, b: string, i: number) => td(p(a, { size: 24, bold: true, line: 1.2 }, 4) + p(b, { size: 9.5, color: SOFT }), { w: c[i], pad: i ? '14px 12px 4px 16px' : '14px 12px 4px 0', edge: `${edge(rule(INK), 'top')}${i ? `; ${edge(LINE, 'left')}` : ''}` }); return table(w, [tr(one('86%', 'of customers would choose us again', 0), one('3', 'new services this year', 1), one('12', 'weeks from start to finish', 2))]); } },
    { name: 'Quote', words: 'testimonial citation', html: ({ w, colour }) => table(w, [tr(td('', { w: 4, fill: colour, size: 1, line: 1 }), td(p('\u201cThey understood the problem in one meeting and solved it in a month.\u201d', { size: 15, italic: true, line: 1.4 }, 8) + p('Anna Example, Example Ltd', { size: 9.5, color: SOFT }), { w: w - 4, pad: '4px 0 4px 20px' }))]) },
    { name: 'Details', words: 'list table label value place time', html: ({ w }) => { const a = Math.round(w * 0.26); const one = (x: string, y: string, first = false) => tr(...[td(x, { w: a, pad: '10px 8px 10px 0', size: 9.5, color: SOFT, edge: `${edge(LINE)}${first ? `; ${edge(rule(INK), 'top')}` : ''}` }), td(y, { w: w - a, pad: '10px 0', size: 10.5, edge: `${edge(LINE)}${first ? `; ${edge(rule(INK), 'top')}` : ''}` })]); return table(w, [one('Place', 'Studio, second floor', true), one('Time', '9:30 to 17:30'), one('Format', 'In person, 24 seats'), one('Language', 'English')]); } },
    { name: 'Bullet list', words: 'points squares', html: ({ w, colour }) => table(w, ['First point, in a few words', 'Second point, in a few words', 'Third point, in a few words'].map((t) => tr(td('&#9632;', { w: 22, pad: '6px 0', size: 8, color: colour, line: 1.9 }), td(t, { w: w - 22, pad: '5px 0' })))) },
    { name: 'Note', words: 'box notice callout info', html: ({ w }) => table(w, [tr(td(p('Note', { size: 9, bold: true }, 4) + p('Use this box for a practical detail or a reminder. Two or three lines are enough.', { size: 10.5, color: SOFT }), { w, pad: '14px 18px', edge: box(LINE), fill: PALE }))]) },
    { name: 'Picture and text', words: 'image card article insight', html: ({ w, colour }) => { const a = Math.round(w * 0.38); return table(w, [tr(td(img(small, a, (a * 2) / 3, 'Describe your picture'), { w: a }), empty(20), td(p('Read the latest article', { bold: true, size: 13 }, 4) + p('One sentence that tells the reader why it is worth their time.', { size: 10.5, color: SOFT }, 8) + p(link('Read the article', colour), { size: 10.5 }), { w: w - a - 20 }))]); } },
    { name: 'Two options', words: 'prices packages offer choice', html: ({ w, colour }) => { const c = split(w, 2, 16); const one = (x: number, n: string, price: string, items: string[], full: boolean) => { const k = full ? on(colour) : INK; return td(p(n, { bold: true, size: 11, color: k }, 2) + p(price, { size: 20, bold: true, color: k, line: 1.3 }, 8) + items.map((t) => p(t, { size: 10, color: k }, 3)).join(''), { w: x, pad: '18px', fill: full ? colour : PALE }); }; return table(w, [tr(one(c[0]!, 'Essential', '€ 480', ['Up to 8 pages', 'Ready in 5 weeks'], false), empty(16), one(c[1]!, 'Complete', '€ 790', ['Up to 20 pages', 'Ready in 8 weeks'], true))]); } },
    { name: 'Questions', words: 'faq answers', html: ({ w }) => table(w, [['How do I change my booking?', 'Reply to this message and we will move it.'], ['Can I bring a colleague?', 'Yes, tell us the name by the day before.']].map(([a, b]) => tr(td(p(a!, { bold: true }, 3) + p(b!, { size: 10.5, color: SOFT }), { w, pad: '12px 0', edge: edge(LINE) })))) },
    { name: 'People', words: 'team speakers photo contacts', html: ({ w }) => { const c = split(w, 3, 16); const one = (x: number, a: string, b: string) => td(`<p align="center" style="margin: 0 0 8px; text-align: center;"><img src="${person}" width="84" height="84" alt="Portrait" border="0"></p>` + p(a, { bold: true, align: 'center', size: 10.5 }, 1) + p(b, { align: 'center', size: 9.5, color: SOFT }), { w: x, align: 'center' }); return table(w, [tr(one(c[0]!, 'Anna Example', 'Design'), empty(16), one(c[1]!, 'Marco Example', 'Development'), empty(16), one(c[2]!, 'Linh Example', 'Support'))]); } },
  ] },
  { name: 'Planning and data', items: [
    editable('Gantt', 'gantt', 'plan schedule project chart tasks'),
    editable('Calendar', 'calendar', 'month dates days'),
    { name: 'Week plan', words: 'schedule timetable days', html: ({ w, colour, language }) => { const c = split(w, 5); const d = (i: number) => say(Date.UTC(2023, 0, 2) + i * DAY, language, { weekday: w < 420 ? 'short' : 'long' }); return table(w, [tr(...c.map((x, i) => td(d(i), { w: x, pad: '7px 8px', fill: colour, color: on(colour), bold: true, size: 9.5, edge: box(LINE) }))), ...[['Kick-off', '', 'Workshop', '', 'Review'], ['', 'Calls', '', 'Calls', '']].map((r) => tr(...r.map((t, i) => td(t, { w: c[i], h: 44, pad: '7px 8px', size: 10, edge: box(LINE) }))))]); } },
    { name: 'Timeline', words: 'history dates milestones', html: ({ w, colour }) => { const a = Math.round(w * 0.2); const one = (x: string, y: string, z: string) => tr(td(x, { w: a, pad: '8px 12px 8px 0', bold: true, size: 10.5, color: colour === '#ffffff' ? INK : colour }), td(p(y, { bold: true }, 2) + p(z, { size: 10, color: SOFT }), { w: w - a, pad: '8px 0 8px 16px', edge: edge(rule(colour), 'left', 3) })); return table(w, [one('March', 'The work begins', 'We agree on the goals and the dates.'), one('May', 'First version', 'You try it with five customers.'), one('July', 'Launch', 'Open to everyone.')]); } },
    { name: 'Agenda', words: 'programme meeting times', html: ({ w, colour }) => { const a = 70, c = Math.round(w * 0.24); return rowsOf(w, [a, w - a - c, c], [['9:30', 'Welcome and coffee', 'Everyone'], ['10:00', 'Results of the year', 'Anna'], ['11:00', 'Plans and questions', 'Marco']], colour, ['Time', 'Topic', 'Who']); } },
    editable('Progress', 'progress', 'bars percent status'),
    editable('Bar chart', 'bars', 'graph diagram figures'),
    { name: 'Status table', words: 'traffic light project', html: ({ w, colour }) => { const c = [Math.round(w * 0.42), Math.round(w * 0.28)]; c.push(w - c[0]! - c[1]!); const one = (a: string, b: string, s: string, f: string, k: string) => tr(td(a, { w: c[0], pad: '9px 10px', size: 10, edge: edge(LINE) }), td(b, { w: c[1], pad: '9px 10px', size: 10, edge: edge(LINE) }), td(s, { w: c[2], pad: '9px 10px', size: 10, bold: true, fill: f, color: k, edge: edge(LINE) })); return table(w, [head(['Topic', 'Who', 'Status'], c, colour), one('Website', 'Anna', 'Finished', '#dff0e3', '#1c5c2e'), one('Brochure', 'Marco', 'In progress', '#fdf0d0', '#6b4a00'), one('Translations', 'Linh', 'Late', '#f9dedc', '#8c1d18')]); } },
    { name: 'Price table', words: 'invoice quote items total', html: ({ w, colour }) => { const c = [0, Math.round(w * 0.16), Math.round(w * 0.2), Math.round(w * 0.22)]; c[0] = w - c[1]! - c[2]! - c[3]!; const r = (x: string[]) => tr(...x.map((t, i) => td(t, { w: c[i], pad: '9px 10px', size: 10, edge: edge(LINE), align: i ? 'right' : undefined }))); return table(w, [head(['Description', 'Qty', 'Price', 'Amount'], c, colour, 1), r(['Design', '3', '€ 400', '€ 1,200']), r(['Development', '5', '€ 450', '€ 2,250']), tr(td('Total', { span: 3, pad: '10px', bold: true, align: 'right' }), td('€ 3,450', { w: c[3], pad: '10px', bold: true, align: 'right' }))]); } },
    { name: 'Comparison', words: 'table features yes no', html: ({ w, colour }) => { const c = [w - 2 * Math.round(w * 0.25), Math.round(w * 0.25), Math.round(w * 0.25)]; const r = (x: string[]) => tr(...x.map((t, i) => td(t, { w: c[i], pad: '9px 10px', size: 10, edge: edge(LINE), align: i ? 'center' : undefined }))); return table(w, [tr(...['&nbsp;', 'Essential', 'Complete'].map((t, i) => td(t, { w: c[i], pad: '8px 10px', fill: colour, color: on(colour), bold: true, size: 10, align: i ? 'center' : undefined }))), r(['Support by email', '&#10003;', '&#10003;']), r(['Support by phone', '\u2013', '&#10003;']), r(['People included', '2', '10'])]); } },
    { name: 'Checklist', words: 'tasks to do', html: ({ w }) => table(w, [['&#10003;', 'Choose the date'], ['&nbsp;', 'Send the invitations'], ['&nbsp;', 'Prepare the room']].map(([a, b]) => tr(td(table(18, [tr(td(a!, { w: 18, h: 18, size: 9, line: 1, align: 'center', middle: true, edge: box('#8a8a8a') }))]), { w: 32, pad: '6px 0' }), td(b!, { w: w - 32, pad: '5px 0' })))) },
    { name: 'Rating', words: 'survey feedback score scale', html: ({ w, colour }) => { const c = split(w, 5); return p('How was your experience with us?', { bold: true, size: 12 }, 8) + table(w, [tr(...c.map((x, i) => td(`<a href="https://example.com" style="color: ${INK}; text-decoration: none;">${i + 1}</a>`, { w: x, pad: '11px 0', align: 'center', bold: true, size: 12, fill: PALE, edge: `${box('#ffffff')}; ${edge(rule(colour), 'bottom', 2)}` }))), tr(td('Poor', { span: 2, pad: '5px 0', size: 9, color: SOFT }), td('Excellent', { span: 3, pad: '5px 0', size: 9, color: SOFT, align: 'right' }))]); } },
  ] },
  { name: 'Closing', items: [
    { name: 'Signature', words: 'sender contact regards', html: ({ w }) => { const a = Math.round(w * 0.5); return table(w, [tr(td(p('Kind regards,', { size: 10.5, color: SOFT }, 4) + p('{{sender_name}}', { bold: true, size: 13 }, 1) + p('{{company_name}}', { size: 10, color: SOFT }), { w: a, pad: '16px 0', edge: edge(LINE, 'top') }), td(p('{{phone}}', { size: 10 }, 3) + p('name@example.com', { size: 10 }, 3) + p(link('example.com', INK), { size: 10 }), { w: w - a, pad: '16px 0 16px 16px', edge: edge(LINE, 'top') }))]); } },
    { name: 'Footer', words: 'legal vat unsubscribe band bottom', html: ({ w, colour }) => table(w, [tr(td('{{company_name}}', { w, pad: '14px 24px', fill: colour, color: on(colour), size: 9.5, bold: true })), tr(td('VAT {{vat_number}}. This message is meant only for the person it is addressed to.', { w, pad: '12px 24px', size: 8.5, color: SOFT }))]) },
  ] },
];
