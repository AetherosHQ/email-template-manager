import type { TemplateDoc } from '../shared/types';
import { PLACEHOLDER } from '../shared/placeholders';
import { isImage, toPicture, type Picture } from './images';
import { S } from './strings';
import { dropped, toast } from './dom';

export interface EditorHooks { change(): void; state(): void; chip(el: HTMLElement): void; svg(p: Picture): Promise<Picture | null> }

export let ed: any;
let baseline = '';
let loading = false;

const PAGE = `
  html { background: #fff; } body { margin: 24px 28px !important; min-height: 60vh; color: #000; line-height: normal; overflow-wrap: break-word; }
  body p { margin: 0 0 1em; }
  .ph { background: #fde3f3; color: #a8036a; outline: 1px solid #e0068f; padding: 0 4px; cursor: pointer !important; white-space: nowrap; }
  img, hr { cursor: default !important; }
  .ph[data-mce-selected] { outline: 2px solid #e0068f !important; }
  table:not([border]) td:not([style*="border"]), table[border="0"] td:not([style*="border"]), td[style*="none"] { outline: 1px dashed rgba(120,90,150,.28); outline-offset: -1px; }
  td[data-mce-selected]::after, th[data-mce-selected]::after { background-color: rgba(224,6,143,.12) !important; border-color: rgba(224,6,143,.5) !important; }
  hr[data-mce-selected] { outline: 2px solid #e0068f !important; } img[data-mce-selected], table[data-mce-selected] { outline: none !important; }
  html > .frame { position: absolute; display: none; pointer-events: none; z-index: 9; box-sizing: border-box; outline: 2px solid #e0068f; } html > .frame.part { outline: 1px dashed #e0068f; background: rgba(224,6,143,.09); }
  html > .drop-line { position: absolute; display: none; height: 3px; background: #e0068f; pointer-events: none; z-index: 10; }
  @media (max-width: 660px) { table.etm-wide, table.etm-band { width: 100% !important; } table.etm-band { table-layout: fixed !important; } td.etm-fill { width: auto !important; } td.etm-fill img { width: 100% !important; } }
  .mce-content-body div.mce-resizehandle { background: #e0068f !important; border-color: #fff !important; }`;

/** The format and language stay in the tooltip, so labels keep short. */
const label = (text: string) => text.split(':')[0]!;
export function chip(text: string, doc: Document): HTMLElement {
  const s = doc.createElement('span');
  s.className = 'ph';
  s.contentEditable = 'false';
  s.dataset.ph = text;
  s.textContent = label(text);
  s.title = `{{${text}}}`;
  return s;
}

/** Turn {{name}} in text into labels. */
export function chipify(root: Node): number {
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) {
    const t = walker.currentNode as Text;
    if (t.data.includes('{{') && !t.parentElement?.closest('.ph, style, script, textarea')) texts.push(t);
  }
  let n = 0;
  for (const t of texts) {
    const parts = document.createDocumentFragment();
    let last = 0;
    for (const m of t.data.matchAll(PLACEHOLDER)) {
      parts.append(t.data.slice(last, m.index), chip(m[1]!.replace(/\u00a0/g, ' '), doc));
      last = m.index + m[0].length;
      n++;
    }
    if (last) { parts.append(t.data.slice(last)); t.replaceWith(parts); }
  }
  return n;
}

const LINES = 'p,td,th,h1,h2,h3,h4,h5,h6';

/** Remove anything that could run. The window's own rules block scripts as well. */
export function clean(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}`, 'text/html');
  doc.querySelectorAll('script, iframe, object, embed, link, meta, base, form > input[type=hidden]').forEach((e) => e.remove());
  for (const el of doc.querySelectorAll('*')) for (const a of [...el.attributes]) {
    if (/^on/i.test(a.name) || (/^(href|src|action|formaction|xlink:href)$/i.test(a.name) && /^\s*(javascript|vbscript|data:text)/i.test(a.value))) el.removeAttribute(a.name);
  }
  // A lone space only keeps an empty line open: show it as an empty line.
  for (const b of doc.querySelectorAll(LINES)) if (b.textContent === '\u00a0' && !b.children.length) b.innerHTML = '<br>';
  chipify(doc.body);
  // The caret needs some text on each side of a label. These marks never reach the file.
  for (const c of doc.querySelectorAll('.ph')) { if (!c.nextSibling?.textContent) c.after('\u200b'); if (!c.previousSibling?.textContent) c.before('\u200b'); }
  return doc.body.innerHTML;
}

export async function startEditor(target: HTMLElement, hooks: EditorHooks): Promise<void> {
  await window.hugerte.init({
    target, height: '100%', width: '100%', resize: false, menubar: false, toolbar: false, statusbar: false, branding: false, contextmenu: false, promotion: false,
    base_url: '/hugerte', suffix: '.min', skin: 'oxide', content_css: false, content_style: PAGE, plugins: 'table lists advlist autolink link',
    browser_spellcheck: true, convert_urls: false, relative_urls: false, entity_encoding: 'raw', indent: false, verify_html: false, valid_elements: '*[*]', valid_children: '+body[style],+div[style]', allow_conditional_comments: true,
    automatic_uploads: false, paste_data_images: true, object_resizing: 'img,table', table_toolbar: '', table_sizing_mode: 'fixed', table_use_colgroups: false, link_context_toolbar: false, formats: { removeformat: [{ selector: 'b,strong,em,i,font,u,strike,s,sub,sup,span:not(.ph)', remove: 'all', split: true, block_expand: true, expand: false, deep: true }, { selector: 'p,div,h1,h2,h3,h4,h5,h6', attributes: ['style', 'class', 'align'], split: false, expand: false, deep: true }] },
    setup(editor: any) {
      ed = editor;
      editor.on('PreInit', () => {
        editor.serializer.addNodeFilter('span', (nodes: any[]) => {
          for (const n of nodes) {
            const name = n.attr('data-ph');
            if (!name || !/\bph\b/.test(n.attr('class') ?? '')) continue;
            const t = new window.hugerte.html.Node('#text', 3);
            t.value = `{{${name}}}`;
            n.replace(t);
          }
        });
      });
      // Outlook closes up empty lines and cells unless they hold a space.
      editor.on('PreProcess', (e: { node: Element }) => { for (const b of e.node.querySelectorAll(LINES)) if (b.children.length === 1 && b.firstElementChild!.nodeName === 'BR' && !b.textContent!.replace(/[\u200b\ufeff\s]/g, '')) b.innerHTML = '&nbsp;';
        // Outlook for Windows reads the size attributes, so they follow the style.
        for (const c of e.node.querySelectorAll<HTMLElement>('td,th,table,img')) for (const k of ['width', 'height'] as const) { const v = parseFloat(c.style[k]); if (c.hasAttribute(k) && /px$/.test(c.style[k]) && v) c.setAttribute(k, String(Math.round(v))); }
      });
      editor.on('PastePostProcess', (e: { node: Node }) => { chipify(e.node); });
      editor.on('input', () => typedChip());
      // Text typed with the caret inside a label would be lost: put the caret after the label.
      editor.on('keydown', (e: KeyboardEvent) => {
        const r: Range = editor.selection.getRng();
        const c = r.collapsed && !e.metaKey && (e.key.length === 1 || e.key === 'Enter') ? (r.startContainer.nodeType === 3 ? r.startContainer.parentElement : r.startContainer as Element)?.closest('.ph') : null;
        if (!c) return;
        const t = editor.getDoc().createTextNode('\u200b');
        c.after(t);
        editor.selection.setCursorLocation(t, 1);
      }, true);
      editor.on('ObjectResized', (e: { target: HTMLElement; width: number; height: number }) => { if (e.target.nodeName === 'IMG') sizeImage(e.target as HTMLImageElement, e.width, e.height); else if (e.target.nodeName === 'TABLE') fitTable(e.target as HTMLTableElement); });
      editor.on('input change undo redo ExecCommand ObjectResized SetContent TableModified', () => { if (!loading) hooks.change(); });
      editor.on('NodeChange SelectionChange undo redo', () => hooks.state());
      editor.on('click', (e: MouseEvent) => { const c = (e.target as Element).closest?.('.ph'); if (c) hooks.chip(c as HTMLElement); });
      const files = async (list: File[]) => {
        for (const f of list) {
          try {
            let p: Picture | null = await toPicture(f);
            if (/\.svg$/i.test(f.name) || f.type === 'image/svg+xml') p = await hooks.svg(p);
            if (p) insertPicture(p);
          } catch { toast(S.badImage); }
        }
      };
      editor.on('paste', (e: ClipboardEvent) => {
        const imgs = [...(e.clipboardData?.files ?? [])].filter(isImage);
        // Word and web pages put a picture of the text beside the text itself: prefer the text.
        if (imgs.length && !e.clipboardData?.getData('text/html')) { e.preventDefault(); void files(imgs); }
      });
      editor.on('drop', (e: DragEvent) => {
        const all = [...(e.dataTransfer?.files ?? [])];
        if (!all.length) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const imgs = all.filter(isImage);
        const range = editor.getDoc().caretRangeFromPoint(e.clientX, e.clientY);
        if (range) editor.selection.setRng(range);
        if (imgs.length) void files(imgs);
        if (all.some((f) => !isImage(f))) document.dispatchEvent(new CustomEvent('import-files', { detail: dropped(e.dataTransfer) }));
      }, true);
    },
  });
}

function typedChip(): void {
  const r: Range = ed.selection.getRng();
  const t = r.startContainer;
  if (t.nodeType !== 3 || !(t as Text).data.slice(0, r.startOffset).endsWith('}}')) return;
  const text = t as Text;
  const m = /\{\{\s*([^{}<>]+?)\s*\}\}$/.exec(text.data.slice(0, r.startOffset));
  if (!m) return;
  ed.undoManager.transact(() => {
    const rest = text.splitText(r.startOffset);
    text.data = text.data.slice(0, m.index);
    const c = chip(m[1]!.replace(/\u00a0/g, ' '), ed.getDoc());
    text.after(c);
    if (!rest.data) rest.data = '\u200b';
    ed.selection.setCursorLocation(rest, rest.data === '\u200b' ? 1 : 0);
  });
}

export function setDoc(doc: TemplateDoc, font: string, size: string): void {
  loading = true;
  const d: Document = ed.getDoc();
  let css = d.getElementById('template-css');
  if (!css) { css = d.createElement('style'); css.id = 'template-css'; d.head.append(css); }
  css.textContent = `body { font-family: ${font}; font-size: ${size}; }\n${doc.headStyles.replace(/\/\* fit \*\/[^]*?\/\* end fit \*\//g, '')}`;
  d.body.style.cssText = doc.bodyStyle;
  ed.setContent(clean(doc.body), { format: 'raw' });
  ed.undoManager.clear();
  ed.undoManager.add();
  ed.selection.setCursorLocation(d.body, 0);
  d.defaultView?.scrollTo(0, 0);
  baseline = content();
  loading = false;
  hookState();
}
const hookState = () => ed.nodeChanged();

const content = (): string => ed.getContent().replace(/\u200b/g, '');

/** The edited HTML, or null when the text is the same as when it was opened. */
export function changedBody(): string | null {
  if (content() === baseline) return null;
  inlineFonts();
  return content();
}
export const markSaved = () => { baseline = content(); };
export const currentBody = () => { inlineFonts(); return content(); };
export const sourceOf = () => content();
export function setSource(html: string): void { ed.undoManager.transact(() => ed.setContent(clean(html), { format: 'raw' })); ed.nodeChanged(); }

/**
 * Outlook ignores a font set on the whole message, so each paragraph and cell carries its own.
 * The values come from what the editor shows.
 */
export function inlineFonts(): void {
  const win: Window = ed.getWin();
  const body: HTMLElement = ed.getBody();
  const own = (el: HTMLElement | null, test: (e: HTMLElement) => boolean) => { for (let e = el; e && e !== body; e = e.parentElement) if (test(e)) return true; return false; };
  for (const el of body.querySelectorAll<HTMLElement>('p,div,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,pre,center')) {
    if (el.closest('[data-mce-bogus]')) continue;
    const direct = [...el.childNodes].some((n) => (n.nodeType === 3 && /[^ \t\r\n]/.test((n as Text).data)) || (n.nodeType === 1 && /^(SPAN|A|B|STRONG|I|EM|U|S|STRIKE|SUB|SUP|BR|SMALL|BIG|CODE)$/.test(n.nodeName)));
    if (!direct) continue;
    const cs = win.getComputedStyle(el);
    const set = (prop: string, value: string) => ed.dom.setStyle(el, prop, value);
    if (!own(el, (e) => !!e.style.fontFamily || e.nodeName === 'FONT' && e.hasAttribute('face'))) set('font-family', cs.fontFamily.replace(/"/g, "'"));
    if (!/^H\d$/.test(el.nodeName) && !own(el, (e) => !!e.style.fontSize || e.nodeName === 'FONT' && e.hasAttribute('size'))) set('font-size', `${Math.round(parseFloat(cs.fontSize) * 0.75 * 10) / 10}pt`);
    if (cs.color !== 'rgb(0, 0, 0)' && !own(el, (e) => !!e.style.color || e.nodeName === 'FONT' && e.hasAttribute('color'))) set('color', cs.color);
  }
}

export function insertPicture(p: Picture): void {
  ed.focus();
  ed.insertContent(`<img src="${p.src}" width="${p.width}" alt="" style="${FLUID(p.width)}">`);
}
const FLUID = (w: number) => `width: ${w}px; max-width: 100%; height: auto;`;
/** A table about as wide as the message fits narrow windows. A smaller one keeps the width it was given. */
export function fitTable(table: HTMLTableElement): void {
  if (table.parentElement !== ed.getBody() || table.classList.contains('etm-band')) return;
  const w = table.style.width || table.getAttribute('width') || '';
  ed.dom.toggleClass(table, 'etm-wide', /^[\d.]+(px)?$/.test(w) && parseFloat(w) >= 480);
  if (!table.className) table.removeAttribute('class');
}
/** Set the size of an image. One that keeps its shape gets no height, so that it is never stretched in a narrow window. */
export function sizeImage(img: HTMLImageElement, w: number, h: number, shape = img.naturalHeight / img.naturalWidth): void {
  [w, h] = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
  const keeps = !img.closest('.etm-band') && Math.abs(h - w * shape) <= Math.max(1.5, h * 0.01);
  ed.dom.setAttribs(img, { width: String(w), height: keeps ? null : String(h) });
  ed.dom.setStyles(img, keeps ? { width: `${w}px`, 'max-width': '100%', height: 'auto' } : { width: '', 'max-width': '', height: '' });
}
export const selectedImage = (): HTMLImageElement | null => { const n = ed?.selection?.getNode(); return n?.nodeName === 'IMG' ? n : null; };
export const change = (fn: () => void) => { ed.undoManager.transact(fn); ed.nodeChanged(); ed.dispatch('change'); };

export function insertPlaceholder(text: string, replace?: HTMLElement): void {
  if (replace?.isConnected) { change(() => { replace.dataset.ph = text; replace.textContent = label(text); replace.title = `{{${text}}}`; }); return; }
  ed.focus();
  ed.insertContent(`${chip(text, document).outerHTML}\u200b`);
}

export interface Picked { image: HTMLImageElement | null; table: HTMLTableElement | null; tables: HTMLTableElement[]; cells: Set<HTMLTableCellElement> }
/** The selected image, and the tables around the selection from the outside in. */
export function picked(): Picked {
  const none: Picked = { image: null, table: null, tables: [], cells: new Set() };
  if (!ed?.initialized) return none;
  const node: Element = ed.selection.getNode();
  const body: HTMLElement = ed.getBody();
  if (!body.contains(node) || node === body) return none;
  const tables: HTMLTableElement[] = [];
  for (let e: Element | null = node; e && e !== body; e = e.parentElement) if (e.nodeName === 'TABLE') tables.unshift(e as HTMLTableElement);
  const table = tables.at(-1) ?? null;
  if (!table) return { ...none, image: selectedImage() };
  const marked = [...table.querySelectorAll<HTMLTableCellElement>('td[data-mce-selected],th[data-mce-selected]')].filter((c) => c.closest('table') === table);
  const one = node.closest('td,th') as HTMLTableCellElement | null;
  return { image: selectedImage(), table, tables, cells: new Set(marked.length ? marked : one && one.closest('table') === table ? [one] : [...table.rows].flatMap((r) => [...r.cells])) };
}
export function selectElement(el: HTMLElement): void { ed.focus(); ed.getBody().querySelectorAll('td[data-mce-selected],th[data-mce-selected]').forEach((c: Element) => c.removeAttribute('data-mce-selected')); ed.selection.select(el); ed.nodeChanged(); }

/** A place for a new block: beside `near`, inside `box`. */
export interface Spot { box: HTMLElement; near: HTMLElement | null; before: boolean }
const isCell = (e: Element | null) => !!e && /^T[DH]$/.test(e.nodeName);
const inner = (e: HTMLElement) => { const cs = getComputedStyle(e); return e.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };
const kids = (e: Element) => [...e.children].filter((c) => !c.hasAttribute('data-mce-bogus')) as HTMLElement[];
/** The place after the caret, or the one under the mouse. Cells that only hold text are left whole, unless the mouse points into one. */
export function spot(e?: MouseEvent): Spot {
  const body: HTMLElement = ed.getBody();
  let node = (e ? e.target : ed.selection.getNode()) as HTMLElement;
  if (!body.contains(node)) node = body;
  const beside = (near: HTMLElement): Spot => { const r = near.getBoundingClientRect(); return { box: near.parentElement!, near, before: !!e && e.clientY < (r.top + r.bottom) / 2 }; };
  if (node === body) {
    const all = kids(body);
    if (!e) { const r: Range = ed.selection.getRng(); const c = r.startContainer === body ? body.childNodes[Math.max(0, r.startOffset - 1)] : null; return { box: body, near: c instanceof body.ownerDocument.defaultView!.HTMLElement && all.includes(c) ? c : all.at(-1) ?? null, before: false }; }
    return all.length ? beside(all.find((c) => c.getBoundingClientRect().bottom >= e.clientY) ?? all.at(-1)!) : { box: body, near: null, before: false };
  }
  for (let n = node; ; n = n.parentElement!) {
    const up = n.parentElement!;
    if (up === body) return beside(n);
    if (!isCell(up) || inner(up) < 240) continue;
    const t = up.closest('table')!.getBoundingClientRect();
    if (e ? e.clientY > t.top + 10 && e.clientY < t.bottom - 10 : !!up.querySelector('table')) return beside(n);
  }
}
/** A message is 600 pixels wide, also when the window shows it smaller. */
export const roomAt = (at: Spot): number => (at.box === ed.getBody() ? 600 : Math.max(240, Math.min(600, Math.floor(inner(at.box)))));
/** Add blocks at a place, with an empty line on both sides of a table, and put the caret after them. */
export function insertBlock(html: string, at: Spot): void {
  const d: Document = ed.getDoc();
  const blank = (x: Element | null | undefined) => x?.nodeName === 'P' && !/[^\u200b\ufeff\s]/.test(x.textContent!) && !x.querySelector('img,table,hr');
  const line = () => { const p = d.createElement('p'); p.style.margin = '0'; p.innerHTML = '<br>'; return p; };
  let first: HTMLElement | undefined;
  ed.focus();
  change(() => {
    const holder = d.createElement('div');
    holder.innerHTML = clean(html);
    const nodes = [...holder.children] as HTMLElement[];
    first = nodes[0]!;
    const near = at.near?.isConnected ? at.near : null;
    if (!near) at.box.append(...nodes); else if (at.before) near.before(...nodes); else near.after(...nodes);
    if (near && blank(near) && kids(at.box).length === nodes.length + 1) near.remove();
    if (first.previousElementSibling?.nodeName === 'TABLE') first.before(line());
    const end = nodes.at(-1)!;
    let next = end.nextElementSibling;
    if (!blank(next) || next!.hasAttribute('data-mce-bogus')) { next = line(); end.after(next); }
    ed.selection.setCursorLocation(next, 0);
  });
  first?.scrollIntoView({ block: 'nearest' });
}

export function insertTable(rows: number, cols: number): void {
  const w = Math.floor(600 / cols);
  const cell = `<td style="width: ${w}px; border: 1px solid #999999; padding: 6px; vertical-align: top;" width="${w}"><br></td>`;
  ed.focus();
  ed.insertContent(`<table class="etm-wide" style="border-collapse: collapse; width: ${w * cols}px;" width="${w * cols}" cellspacing="0" cellpadding="0" border="0"><tbody>${`<tr>${cell.repeat(cols)}</tr>`.repeat(rows)}</tbody></table><p><br></p>`);
}

export const hasRemoteImages = (): boolean => /(?:src|background)\s*=\s*["']https?:|url\(\s*["']?https?:/i.test(ed.getContent());
