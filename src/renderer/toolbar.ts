import type { Settings } from '../shared/types';
import { button, closePopover, field, h, icon, iconButton, popover, sheet, toast, type IconName } from './dom';
import { api } from './bridge';
import { change, ed, insertPicture, insertTable, picked, selectedImage } from './editor';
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
let inspect: () => void;
let installed: string[] | null = null;
const states: (() => void)[] = [];

export const hex = (css: string): string => {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(css);
  if (!m) return /^#[0-9a-f]{6}$/i.test(css) ? css : '#000000';
  return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
};

/** Swatches, saved colours and a free choice. `pick` gets '' for no colour. */
export function colourPanel(pick: (c: string) => void, start = '#e0068f'): HTMLElement {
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

/** A field that shows a colour and opens the panel. */
export function colour(label: string, value: string, fn: (c: string) => void): HTMLElement {
  const clear = !value || /^rgba\(.*, 0\)$|^transparent$/.test(value);
  const b = h('button', { type: 'button', class: 'input colour', 'aria-label': label, onclick: () => { popover(b, [colourPanel((c) => { closePopover(); fn(c); }, clear ? undefined : hex(value))]); } },
    h('i', { style: clear ? '' : `background:${value}` }), clear ? S.none : hex(value));
  return b;
}

export const exec = (cmd: string, value?: unknown) => { ed.focus(); ed.execCommand(cmd, false, value); };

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
  return picked().table ? [label, g, button(S.tableSettings, () => { closePopover(); inspect(); }, { icon: 'settings' })] : [label, g];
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

export function pickImage(use: (p: Picture) => void): void {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/svg+xml,image/webp,.svg' });
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    try { let p: Picture | null = await toPicture(f); if (isSvg(f)) p = await confirmSvg(p); if (p) use(p); } catch { toast(S.badImage); }
  });
  input.click();
}
export const insertImage = () => pickImage(insertPicture);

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

async function fonts(): Promise<string[]> {
  if (installed) return installed;
  const safe = new Set(SAFE_FONTS.map(([, n]) => n));
  try { installed = [...new Set(await api.fonts())].filter((f) => !safe.has(f) && !f.startsWith('.')).sort(); } catch { installed = []; }
  return installed;
}

export function buildToolbar(get: () => Settings, save: (c: string[]) => void, placeholder: (anchor: HTMLElement) => void, openInspector: () => void, components: () => void): HTMLElement {
  inspect = openInspector;
  settings = get;
  saveColours = save;
  const fontName = h('span', {}, 'Arial');
  const font = h('button', { type: 'button', class: 'drop font', 'data-tip': S.font, 'aria-label': S.font, onmousedown: (e: Event) => e.preventDefault(), onclick: async () => {
    const mark = ed.selection.getRng().cloneRange() as Range;
    const pick = (css: string) => { closePopover(); ed.focus(); ed.selection.setRng(mark); exec('FontName', css); };
    const row = (css: string, name: string) => h('button', { type: 'button', class: 'line', style: `font-family:${css}`, onclick: () => pick(css) }, name);
    // Reading every font on the computer can take seconds: the menu opens first, and they join it when ready.
    const rest = h('div', {});
    popover(font, [h('div', { class: 'cap' }, S.safeFonts), ...SAFE_FONTS.map(([c, n]) => row(c, n)), rest], { class: 'list fonts-list' });
    const others = await fonts();
    if (others.length) rest.append(h('div', { class: 'cap' }, S.otherFonts), ...others.map((f) => row(`'${f.replace(/'/g, '')}', Arial, sans-serif`, f)));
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
  const parts = iconButton('blocks', S.components, () => components());
  parts.append(S.components);
  parts.classList.add('labelled');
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
    iconButton('link', S.link, linkDialog), iconButton('image', S.insertImage, () => insertImage()), menuButton('table', S.table, tablePanel, 'form'), iconButton('borders', S.inspector, () => inspect()), ph, parts, sep(),
    command('clear', S.clear, 'RemoveFormat'));
  return bar;
}
export const refreshToolbar = () => { if (ed?.initialized) for (const s of states) try { s(); } catch { /* selection between states */ } };
export const openMenu = (name: string) => document.querySelector<HTMLButtonElement>(`.toolbar [data-menu="${name}"]`)?.click();
