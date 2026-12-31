import type { Settings } from '../shared/types';
import { button, closePopover, field, h, icon, iconButton, popover, select, sheet, toast, type IconName } from './dom';
import { change, currentTable, ed, insertPicture, insertTable, selectedImage, setSource, sourceOf } from './editor';
import { setBorders, type Choice } from './borders';
import { isSvg, toPicture, type Picture } from './images';
import { S } from './strings';

export const SAFE_FONTS: [string, string][] = [
  ['Arial, Helvetica, sans-serif', 'Arial'], ['Calibri, Carlito, sans-serif', 'Calibri'], ["Aptos, Calibri, sans-serif", 'Aptos'], ["'Courier New', Courier, monospace", 'Courier New'], ['Georgia, serif', 'Georgia'],
  ['Tahoma, Geneva, sans-serif', 'Tahoma'], ["'Times New Roman', Times, serif", 'Times New Roman'], ["'Trebuchet MS', sans-serif", 'Trebuchet MS'], ['Verdana, Geneva, sans-serif', 'Verdana'],
];
const SIZES = ['8', '9', '10', '10.5', '11', '12', '14', '16', '18', '20', '24', '28', '36', '48', '72'];
const PALETTE = ['#000000', '#444444', '#777777', '#bbbbbb', '#eeeeee', '#ffffff', '#c00000', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#00897b', '#1e88e5', '#0a3d91', '#6d28d9', '#940074', '#fde3f3', '#ffe9b3', '#fff59d', '#dff5e1', '#dcedff', '#e9e0ff'];

let settings: () => Settings;
let saveColours: (c: string[]) => void;
let installed: string[] | null = null;
const states: (() => void)[] = [];

const hex = (css: string): string => {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(css);
  if (!m) return /^#[0-9a-f]{6}$/i.test(css) ? css : '#000000';
  return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
};

/** Swatches, saved colours and a free choice. `pick` gets '' for no colour. */
function colourPanel(pick: (c: string) => void, start = '#e0068f'): HTMLElement {
  const swatch = (c: string) => h('button', { type: 'button', class: 'swatch', style: `background:${c}`, title: c, 'aria-label': c, onclick: () => pick(c), oncontextmenu: (e: Event) => { e.preventDefault(); if (settings().colours.includes(c)) { saveColours(settings().colours.filter((x) => x !== c)); mine(); } } });
  const own = h('div', { class: 'swatches' });
  const mine = () => own.replaceChildren(...settings().colours.map(swatch));
  const wheel = h('input', { type: 'color', value: start, 'aria-label': S.colour });
  const code = h('input', { class: 'input mono', value: start, maxlength: 7, 'aria-label': S.colour });
  const valid = () => /^#[0-9a-f]{6}$/i.test(code.value);
  wheel.addEventListener('input', () => { code.value = wheel.value; });
  code.addEventListener('input', () => { if (valid()) wheel.value = code.value; });
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter' && valid()) { e.preventDefault(); pick(code.value); } });
  mine();
  return h('div', { class: 'colours' },
    h('div', { class: 'swatches' }, ...PALETTE.map(swatch)),
    h('div', { class: 'cap' }, S.myColours), own,
    h('div', { class: 'row' }, wheel, code, button(S.apply, () => { if (valid()) pick(code.value); })),
    h('div', { class: 'row' }, button(S.noColour, () => pick(''), { kind: 'ghost' }), button(S.saveColour, () => { if (valid() && !settings().colours.includes(code.value.toLowerCase())) { saveColours([...settings().colours, code.value.toLowerCase()]); mine(); } }, { kind: 'ghost' })));
}

const exec = (cmd: string, value?: unknown) => { ed.focus(); ed.execCommand(cmd, false, value); };

function command(name: IconName, tip: string, cmd: string, state?: string): HTMLButtonElement {
  const b = iconButton(name, tip, () => exec(cmd));
  if (state) states.push(() => { b.dataset.active = String(!!ed.queryCommandState(state)); });
  return b;
}

function menuButton(name: IconName, tip: string, content: () => HTMLElement[], cls = ''): HTMLButtonElement {
  const b = iconButton(name, tip, () => { popover(b, content(), { class: cls }); });
  b.append(icon('down'));
  b.classList.add('has-menu');
  b.dataset.menu = name;
  return b;
}

const blocks = (): HTMLElement[] => ed.selection.getSelectedBlocks();

function tablePanel(): HTMLElement[] {
  const label = h('div', { class: 'cap' }, S.insertTable);
  const g = h('div', { class: 'grid-pick' });
  for (let r = 1; r <= 8; r++) for (let c = 1; c <= 8; c++) {
    g.append(h('button', { type: 'button', 'aria-label': `${r} × ${c}`, onmouseenter: () => { label.textContent = `${r} × ${c}`; [...g.children].forEach((x, i) => x.classList.toggle('on', Math.floor(i / 8) < r && i % 8 < c)); }, onclick: () => { closePopover(); insertTable(r, c); } }));
  }
  const t = currentTable();
  if (!t) return [label, g];
  const op = (text: string, cmd: string, disabled = false) => { const b = button(text, () => { closePopover(); exec(cmd); ed.dispatch('change'); }, { kind: 'ghost' }); b.disabled = disabled; return b; };
  const cells = [...t.cells];
  const first = cells[0]!;
  const each = (prop: string, value: string, attr?: string) => change(() => cells.forEach((c) => { ed.dom.setStyle(c, prop, value); if (attr) ed.dom.setAttrib(c, attr, value.replace('px', '')); }));
  const num = (value: number, label2: string, fn: (n: number) => void) => { const i = h('input', { class: 'input', type: 'number', min: 0, max: 2000, value: String(Math.round(value)), 'aria-label': label2, onchange: () => fn(Math.max(0, Number(i.value) || 0)) }); return i; };
  const cs = getComputedStyle(first);
  return [label, g, h('div', { class: 'ops' },
    op(S.rowAbove, 'mceTableInsertRowBefore'), op(S.rowBelow, 'mceTableInsertRowAfter'), op(S.colLeft, 'mceTableInsertColBefore'), op(S.colRight, 'mceTableInsertColAfter'),
    op(S.delRow, 'mceTableDeleteRow'), op(S.delCol, 'mceTableDeleteCol'), op(S.merge, 'mceTableMergeCells', cells.length < 2), op(S.split, 'mceTableSplitCells', !cells.some((c) => c.colSpan > 1 || c.rowSpan > 1)), op(S.delTable, 'mceTableDelete')),
  h('div', { class: 'cap' }, S.cell),
  h('div', { class: 'pair' },
    field(S.padding, num(parseFloat(cs.paddingTop), S.padding, (n) => each('padding', `${n}px`))),
    field(S.width, num(first.offsetWidth, S.width, (n) => each('width', n ? `${n}px` : '', 'width'))),
    field(S.valign, select([['top', S.top], ['middle', S.middle], ['bottom', S.bottom]], cs.verticalAlign, (v) => each('vertical-align', v), S.valign)),
    field(S.cellBg, button(S.colour, (e) => { const at = (e.currentTarget as HTMLElement).getBoundingClientRect(); popover(at, [colourPanel((c) => { closePopover(); change(() => cells.forEach((x) => { ed.dom.setStyle(x, 'background-color', c); ed.dom.setAttrib(x, 'bgcolor', c || null); })); }, hex(cs.backgroundColor))]); })))];
}

const line = { width: 1, style: 'solid', colour: '#000000', whole: false };
function borderPanel(): HTMLElement[] {
  const t = currentTable();
  if (!t) return [h('p', { class: 'note' }, S.noTable)];
  const run = (choice: Choice) => {
    const cells = line.whole ? new Set([...t.table.rows].flatMap((r) => [...r.cells])) : t.cells;
    change(() => setBorders(t.table, cells, choice, `${line.width}px ${line.style} ${line.colour}`, (el, p, v) => ed.dom.setStyle(el, p, v)));
  };
  const seg = h('div', { class: 'seg' });
  const drawSeg = () => seg.replaceChildren(...([[false, S.cell], [true, S.wholeTable]] as const).map(([v, text]) => h('button', { type: 'button', 'data-active': String(line.whole === v), onclick: () => { line.whole = v; drawSeg(); } }, text)));
  drawSeg();
  const width = h('input', { class: 'input', type: 'number', min: 1, max: 20, value: String(line.width), onchange: () => { line.width = Math.min(20, Math.max(1, Number(width.value) || 1)); } });
  const colour = h('input', { class: 'input', type: 'color', value: line.colour, oninput: () => { line.colour = colour.value; } });
  const side = (c: Choice, text: string) => h('button', { type: 'button', class: 'side', onclick: () => { width.dispatchEvent(new Event('change')); run(c); } }, h('i', { class: `edge ${c}` }), text);
  return [seg, h('div', { class: 'pair' }, field(S.width, width), field(S.style, select([['solid', S.solid], ['dashed', S.dashed], ['dotted', S.dotted], ['double', S.double]], line.style, (v) => { line.style = v; if (v === 'double' && line.width < 3) { line.width = 3; width.value = '3'; } }, S.style)), field(S.colour, colour)),
    h('div', { class: 'sides' }, side('all', S.all), side('outer', S.outer), side('inner', S.inner), side('top', S.top), side('right', S.right), side('bottom', S.bottom), side('left', S.left), side('none', S.none))];
}

/** Show an SVG after conversion, before it goes into the message. */
export function confirmSvg(p: Picture): Promise<Picture | null> {
  return new Promise((done) => {
    let result: Picture | null = null;
    const ratio = p.height / p.width;
    const width = h('input', { class: 'input', type: 'number', min: 8, max: 1200, value: String(p.width) });
    const img = h('img', { src: p.src, alt: '' });
    const show = () => { img.style.width = `${Math.min(Number(width.value) || p.width, 440)}px`; };
    width.addEventListener('input', show);
    show();
    const el = sheet(S.svgTitle, [h('p', { class: 'lead' }, S.svgLead), h('div', { class: 'picture' }, img), field(S.width, width)],
      [button(S.cancel, () => el.close(), { kind: 'ghost' }), button(S.insert, () => { const w = Math.min(1200, Math.max(8, Number(width.value) || p.width)); result = { ...p, width: w, height: Math.round(w * ratio) }; el.close(); }, { kind: 'primary' })], { onclose: () => done(result) });
  });
}

function pickImage(use: (p: Picture) => void): void {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/svg+xml,image/webp,.svg' });
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    try { let p: Picture | null = await toPicture(f); if (isSvg(f)) p = await confirmSvg(p); if (p) use(p); } catch { toast(S.badImage); }
  });
  input.click();
}
export const insertImage = () => pickImage(insertPicture);

function imagePanel(): HTMLElement[] {
  const img = selectedImage();
  const add = button(S.insertImage, () => { closePopover(); insertImage(); }, { icon: 'plus' });
  if (!img) return [add];
  const set = (fn: () => void) => change(() => { fn(); });
  const ratio = (img.naturalHeight || img.offsetHeight) / (img.naturalWidth || img.offsetWidth || 1);
  const size = (w: number) => { ed.dom.setAttribs(img, { width: String(w), height: String(Math.round(w * ratio)) }); ed.dom.setStyles(img, { width: '', height: '' }); };
  const width = h('input', { class: 'input', type: 'number', min: 8, max: 2000, value: String(img.offsetWidth), onchange: () => set(() => size(Math.max(8, Number(width.value) || 8))) });
  const alt = h('input', { class: 'input', value: img.alt, onchange: () => set(() => ed.dom.setAttrib(img, 'alt', alt.value)) });
  return [field(S.width, width), field(S.alt, alt),
    field(S.imageAlign, select([['', S.inline], ['left', S.left], ['right', S.right]], img.style.float || img.align, (v) => set(() => { ed.dom.setStyle(img, 'float', v); ed.dom.setAttrib(img, 'align', v || null); ed.dom.setStyle(img, 'margin', v === 'left' ? '0 12px 6px 0' : v === 'right' ? '0 0 6px 12px' : ''); }), S.imageAlign)),
    h('div', { class: 'row' }, button(S.replace, () => { closePopover(); pickImage((p) => set(() => { const w = img.offsetWidth; ed.dom.setAttribs(img, { src: p.src, 'data-mce-src': p.src, width: String(w), height: String(Math.round((w * p.height) / p.width)) }); ed.dom.setStyles(img, { width: '', height: '' }); })); }), button(S.imageLink, () => { closePopover(); linkDialog(); })), add];
}

export function linkDialog(): void {
  const a = ed.dom.getParent(ed.selection.getNode(), 'a[href]') as HTMLAnchorElement | null;
  const img = selectedImage();
  const selected = ed.selection.getContent({ format: 'text' }) as string;
  const mark = ed.selection.getRng().cloneRange() as Range;
  const url = h('input', { class: 'input', value: a?.getAttribute('href') ?? '', placeholder: S.linkHint });
  const text = h('input', { class: 'input', value: a?.textContent || selected });
  const back = () => { ed.focus(); ed.selection.setRng(mark); };
  const ok = () => {
    let to = url.value.trim();
    if (/^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/.test(to)) to = `mailto:${to}`;
    else if (to && !/^([a-z][a-z\d+.-]*:|#|\{\{)/i.test(to)) to = `https://${to}`;
    if (/^(javascript|vbscript|data):/i.test(to)) to = '';
    el.close();
    back();
    if (!to) { ed.execCommand('unlink'); return; }
    const words = text.value.trim();
    change(() => {
      if (a) { ed.dom.setAttribs(a, { href: to, 'data-mce-href': to }); if (!img && words && words !== a.textContent) a.textContent = words; }
      else if (img || (selected && words === selected)) ed.execCommand('mceInsertLink', false, { href: to });
      else ed.insertContent(`<a href="${ed.dom.encode(to)}">${ed.dom.encode(words || to.replace(/^(mailto:|https?:\/\/)/, ''))}</a>`);
    });
  };
  for (const i of [url, text]) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
  const el = sheet(S.linkTitle, [field(S.address, url), img ? null : field(S.text, text)], [a && button(S.remove, () => { el.close(); back(); ed.execCommand('unlink'); }, { kind: 'ghost' }), button(S.cancel, () => el.close(), { kind: 'ghost' }), button(S.apply, ok, { kind: 'primary' })]);
  url.focus();
}

export function sourceDialog(): void {
  const images: string[] = [];
  // Embedded images are long: show a short name for each and put the data back on apply.
  const short = sourceOf().replace(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g, (d) => { let i = images.indexOf(d); if (i < 0) i = images.push(d) - 1; return `embedded:${i + 1}`; });
  const box = h('textarea', { class: 'input mono source', spellcheck: 'false', 'aria-label': S.source });
  box.value = short.replace(/(<\/(?:p|div|tr|table|ul|ol|li|h\d|tbody|thead)>)(?=<)/g, '$1\n');
  const el = sheet(S.source, [box], [button(S.cancel, () => el.close(), { kind: 'ghost' }), button(S.apply, () => { setSource(box.value.replace(/embedded:(\d+)/g, (w, n: string) => images[Number(n) - 1] ?? w)); el.close(); ed.dispatch('change'); }, { kind: 'primary' })], { wide: true });
}

async function fonts(): Promise<string[]> {
  if (installed) return installed;
  const safe = new Set(SAFE_FONTS.map(([, n]) => n));
  try { installed = [...new Set((await (window as unknown as { queryLocalFonts(): Promise<{ family: string }[]> }).queryLocalFonts()).map((f) => f.family))].filter((f) => !safe.has(f) && !f.startsWith('.')).sort(); } catch { installed = []; }
  return installed;
}

export function buildToolbar(get: () => Settings, save: (c: string[]) => void, placeholder: (anchor: HTMLElement) => void): HTMLElement {
  settings = get;
  saveColours = save;
  const fontName = h('span', {}, 'Arial');
  const font = h('button', { type: 'button', class: 'drop font', 'data-tip': S.font, 'aria-label': S.font, onmousedown: (e: Event) => e.preventDefault(), onclick: async () => {
    const mark = ed.selection.getRng().cloneRange() as Range;
    const pick = (css: string) => { closePopover(); ed.focus(); ed.selection.setRng(mark); exec('FontName', css); };
    const row = (css: string, name: string) => h('button', { type: 'button', class: 'line', style: `font-family:${css}`, onclick: () => pick(css) }, name);
    const others = await fonts();
    popover(font, [h('div', { class: 'cap' }, S.safeFonts), ...SAFE_FONTS.map(([c, n]) => row(c, n)), others.length ? h('div', { class: 'cap' }, S.otherFonts) : h('span'), ...others.map((f) => row(`'${f.replace(/'/g, '')}', Arial, sans-serif`, f))], { class: 'list' });
  } }, fontName, icon('down'));
  const sizeName = h('span', {}, '11');
  const size = h('button', { type: 'button', class: 'drop', 'data-tip': S.size, 'aria-label': S.size, onmousedown: (e: Event) => e.preventDefault(), onclick: () => { popover(size, SIZES.map((s) => h('button', { type: 'button', class: 'line', onclick: () => { closePopover(); exec('FontSize', `${s}pt`); } }, s)), { class: 'list narrow' }); } }, sizeName, icon('down'));
  states.push(() => {
    const cs = getComputedStyle(ed.selection.getNode());
    fontName.textContent = cs.fontFamily.split(',')[0]!.replace(/["']/g, '');
    sizeName.textContent = String(Math.round(parseFloat(cs.fontSize) * 7.5) / 10);
  });
  const ph = iconButton('braces', S.placeholder, () => placeholder(ph));
  ph.append(S.placeholder);
  ph.classList.add('labelled');
  const sep = () => h('span', { class: 'sep' });
  const bar = h('div', { class: 'toolbar', role: 'toolbar' },
    iconButton('undo', S.undo, () => exec('Undo')), iconButton('redo', S.redo, () => exec('Redo')), sep(), font, size, sep(),
    command('bold', S.bold, 'Bold', 'Bold'), command('italic', S.italic, 'Italic', 'Italic'), command('underline', S.underline, 'Underline', 'Underline'), command('strike', S.strike, 'Strikethrough', 'Strikethrough'),
    menuButton('colour', S.textColour, () => [colourPanel((c) => { closePopover(); c ? exec('ForeColor', c) : exec('mceRemoveTextcolor', 'forecolor'); }, hex(getComputedStyle(ed.selection.getNode()).color))]),
    menuButton('highlight', S.highlight, () => [colourPanel((c) => { closePopover(); c ? exec('HiliteColor', c) : exec('mceRemoveTextcolor', 'hilitecolor'); }, '#fff59d')]),
    menuButton('fill', S.background, () => [colourPanel((c) => { closePopover(); change(() => blocks().forEach((b) => { ed.dom.setStyle(b, 'background-color', c); if (c && !b.style.padding) ed.dom.setStyle(b, 'padding', '8px'); })); }, '#fde3f3')]), sep(),
    command('left', S.alignLeft, 'JustifyLeft', 'JustifyLeft'), command('centre', S.alignCentre, 'JustifyCenter', 'JustifyCenter'), command('right', S.alignRight, 'JustifyRight', 'JustifyRight'), command('justify', S.justify, 'JustifyFull', 'JustifyFull'),
    menuButton('spacing', S.spacing, () => ['1', '1.15', '1.3', '1.5', '2'].map((v) => h('button', { type: 'button', class: 'line', onclick: () => { closePopover(); exec('LineHeight', v); } }, v)), 'list narrow'),
    command('bullets', S.bullets, 'InsertUnorderedList', 'InsertUnorderedList'), command('numbers', S.numbers, 'InsertOrderedList', 'InsertOrderedList'), command('outdent', S.outdent, 'Outdent'), command('indent', S.indent, 'Indent'), sep(),
    iconButton('link', S.link, linkDialog), menuButton('image', S.image, imagePanel, 'form'), menuButton('table', S.table, tablePanel, 'form'), menuButton('borders', S.borders, borderPanel, 'form'), ph, sep(),
    command('clear', S.clear, 'RemoveFormat'), iconButton('code', S.source, sourceDialog));
  return bar;
}
export const refreshToolbar = () => { if (ed?.initialized) for (const s of states) try { s(); } catch { /* selection between states */ } };
export const openMenu = (name: string) => document.querySelector<HTMLButtonElement>(`.toolbar [data-menu="${name}"]`)?.click();
