import type { CustomValue, Settings, TemplateDoc } from '../shared/types';
import { BUILT_IN, LANGUAGES, NAME, parsePlaceholder, resolve } from '../shared/placeholders';
import { api } from './bridge';
import { confirm, button, closePopover, fail, field, h, iconButton, popover, select, sheet, toast } from './dom';
import { SAFE_FONTS } from './toolbar';
import { S } from './strings';

const FORMATS = ['dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd', 'd MMMM yyyy', 'd MMM yyyy', 'EEEE d MMMM yyyy', 'MMMM yyyy', 'dd.MM.yyyy'];
const languages = Object.entries(LANGUAGES) as [string, string][];
const now = (s: Settings, format: string, language: string) => resolve(`today:${format}`, { now: new Date(), dateFormat: s.dateFormat, language, values: [] }) ?? format;
const formatOptions = (s: Settings, language: string): [string, string][] => FORMATS.map((f) => [f, now(s, f, language)]);

/** Choose a placeholder. Dates open a small form for format, language and offset. */
export function placeholderMenu(anchor: Element, s: Settings, use: (text: string) => void, manage: () => void, current?: string): void {
  const parsed = current ? parsePlaceholder(current) : null;
  if (parsed && (BUILT_IN as readonly string[]).includes(parsed.name)) { dateForm(anchor.getBoundingClientRect(), s, parsed.name, use, current); return; }
  const at = anchor.getBoundingClientRect();
  const ctx = { now: new Date(), dateFormat: s.dateFormat, language: s.language, values: s.values };
  const line = (name: string, note: string, go: () => void) => h('button', { type: 'button', class: `line two ${parsed?.name === name ? 'on' : ''}`, onclick: go }, h('span', {}, name), h('small', {}, note));
  popover(anchor, [
    h('div', { class: 'cap' }, S.dates),
    ...BUILT_IN.map((n) => line(S.builtIn[n]!, resolve(n, ctx) ?? '', () => dateForm(at, s, n, use))),
    h('div', { class: 'cap' }, S.custom),
    ...s.values.map((v) => line(v.name, v.ask ? S.asked : v.value.split('\n')[0] || S.empty, () => { closePopover(); use(v.name); })),
    button(S.manage, () => { closePopover(); manage(); }, { kind: 'ghost' }),
  ], { class: 'list wide' });
}

function dateForm(at: DOMRect, s: Settings, name: string, use: (text: string) => void, current?: string): void {
  const p = current ? parsePlaceholder(current) : null;
  let format = p?.format ?? '';
  let language = p?.language ?? '';
  const unit = p?.unit ?? 'd';
  const offset = h('input', { class: 'input', type: 'number', min: -3650, max: 3650, value: String(p?.offset ?? 0) });
  const out = h('output', { class: 'result' });
  const text = () => {
    const n = Math.trunc(Number(offset.value) || 0);
    return name + (n && name !== 'now' ? `${n > 0 ? '+' : '-'}${Math.abs(n)}${unit === 'd' ? '' : unit}` : '') + (format ? `:${format}` : '') + (language ? `:${language}` : '');
  };
  const show = () => { out.textContent = resolve(text(), { now: new Date(), dateFormat: s.dateFormat, language: s.language, values: [] }); };
  offset.addEventListener('input', show);
  const parts: HTMLElement[] = [h('div', { class: 'cap' }, S.builtIn[name]!)];
  if (name !== 'now') parts.push(field(S.offset, offset));
  if (name === 'today') parts.push(field(S.format, select([['', S.defaultChoice], ...formatOptions(s, language || s.language)], format, (v) => { format = v; show(); }, S.format)));
  if (['today', 'day', 'month'].includes(name)) parts.push(field(S.language, select([['', S.defaultChoice], ...languages], language, (v) => { language = v; show(); }, S.language)));
  show();
  popover(at, [...parts, field(S.result, out), h('div', { class: 'row end' }, button(current ? S.apply : S.insert, () => { closePopover(); use(text()); }, { kind: 'primary' }))], { class: 'form' });
}

export function valuesSheet(get: () => Settings, save: (s: Settings) => Promise<void>, beforeRename: () => Promise<void>): void {
  type Row = { v: CustomValue; was: string; el: HTMLElement; name: HTMLInputElement };
  const rows: Row[] = [];
  const list = h('div', { class: 'values' });
  const used = (r: Row, name: string) => (BUILT_IN as readonly string[]).includes(name) || rows.some((o) => o !== r && o.v.name === name);
  const problem = (r: Row) => (!NAME.test(r.v.name) ? S.badName : used(r, r.v.name) ? S.takenName : '');
  const add = (v: CustomValue, was: string): Row => {
    const name = h('input', { class: 'input mono', value: v.name, 'aria-label': S.valueName, placeholder: 'vat_number', spellcheck: 'false' });
    const value = h('textarea', { class: 'input', rows: Math.min(4, v.value.split('\n').length), 'aria-label': S.value });
    value.value = v.value;
    const ask = h('input', { type: 'checkbox', checked: v.ask });
    const note = h('small', { class: 'bad' });
    const row: Row = { v: { ...v }, was, name, el: h('div', { class: 'value-row' }, h('div', {}, name, note), value, h('label', { class: 'check' }, ask, S.ask), iconButton('trash', S.remove, () => { rows.splice(rows.indexOf(row), 1); row.el.remove(); })) };
    const check = () => { note.textContent = row.v.name ? problem(row) : ''; };
    name.addEventListener('input', () => { row.v.name = name.value = name.value.replace(/\s/g, '_'); check(); });
    value.addEventListener('input', () => { row.v.value = value.value; value.rows = Math.min(4, value.value.split('\n').length); });
    ask.addEventListener('change', () => { row.v.ask = ask.checked; });
    rows.push(row);
    list.append(row.el);
    return row;
  };
  get().values.forEach((v) => add(v, v.name));
  const done = async () => {
    for (const r of rows.filter((x) => !x.v.name && !x.v.value)) rows.splice(rows.indexOf(r), 1);
    const bad = rows.find(problem);
    if (bad) { bad.name.focus(); toast(problem(bad)); return; }
    el.close();
    try {
      await save({ ...get(), values: rows.map((r) => r.v) });
      await beforeRename();
      for (const r of rows.filter((x) => x.was && x.was !== x.v.name)) {
        const n = (await api.using(r.was)).length;
        if (n && await confirm(S.updateUses(n, r.was, r.v.name), S.updateUsesDetail, S.update)) await api.renameValue(r.was, r.v.name);
      }
    } catch (e) { fail(e); }
  };
  const el = sheet(S.valuesTitle, [h('p', { class: 'lead' }, S.valuesLead), list, button(S.addValue, () => add({ name: '', value: '', ask: false }, '').name.focus(), { icon: 'plus' })],
    [button(S.cancel, () => el.close(), { kind: 'ghost' }), button(S.done, () => void done(), { kind: 'primary' })], { wide: true });
}

export function settingsSheet(s: Settings, save: (s: Settings) => Promise<void>, library: () => Promise<Settings | null>): void {
  let cur = { ...s };
  const put = (p: Partial<Settings>) => { cur = { ...cur, ...p }; save(cur).catch(fail); };
  const where = h('span', { class: 'path' }, `\u200e${s.library}`);
  const sizes: [string, string][] = ['9pt', '10pt', '10.5pt', '11pt', '12pt', '14pt'].map((x) => [x, x.replace('pt', '')]);
  sheet(S.settingsTitle, [
    field(S.appearance, select([['system', S.system], ['dark', S.dark], ['light', S.light]], s.theme, (v) => put({ theme: v as Settings['theme'] }), S.appearance)),
    h('div', { class: 'pair' }, field(S.dateFormat, select(formatOptions(s, s.language), s.dateFormat, (v) => put({ dateFormat: v }), S.dateFormat)), field(S.dateLanguage, select(languages, s.language, (v) => put({ language: v }), S.dateLanguage))),
    h('div', { class: 'pair' }, field(S.defaultFont, select(SAFE_FONTS, s.font, (v) => put({ font: v }), S.defaultFont)), field(S.size, select(sizes, s.fontSize, (v) => put({ fontSize: v }), S.size))),
    field(S.library, h('div', { class: 'row' }, where, button(S.change, async () => { const n = await library(); if (n) { cur = n; where.textContent = `\u200e${n.library}`; } }))),
  ], []);
}

/** Ask for missing and per-message values. Resolves to null when cancelled. */
export function askValues(names: { name: string; value: string }[], action: string): Promise<Record<string, string> | null> {
  if (!names.length) return Promise.resolve({});
  return new Promise((done) => {
    let result: Record<string, string> | null = null;
    const inputs = names.map((n) => { const i = h('textarea', { class: 'input', rows: 1 }); i.value = n.value; return i; });
    const ok = () => { result = Object.fromEntries(names.map((n, i) => [n.name, inputs[i]!.value] as const).filter(([, v]) => v.trim())); el.close(); };
    inputs.forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ok(); } }));
    const el = sheet(S.askTitle, [h('p', { class: 'lead' }, S.askLead), ...names.map((n, i) => field(n.name.replace(/_/g, ' '), inputs[i]!))],
      [button(S.cancel, () => el.close(), { kind: 'ghost' }), button(action, ok, { kind: 'primary' })], { onclose: () => done(result) });
    inputs[0]!.focus();
  });
}

export function previewSheet(doc: TemplateDoc, open: () => void): void {
  const frame = h('iframe', { class: 'preview', sandbox: '', title: S.preview });
  frame.srcdoc = `<!DOCTYPE html><html><head><style>body{background:#fff;color:#000;margin:20px}${doc.headStyles.replace(/<\/style/gi, '')}</style></head><body style="${doc.bodyStyle.replace(/"/g, "'")}">${doc.body}</body></html>`;
  const row = (label: string, value: string) => (value ? h('div', { class: 'meta' }, h('b', {}, label), h('span', {}, value)) : null);
  const el = sheet(S.preview, [row(S.to, doc.to), row(S.cc, doc.cc), row(S.bcc, doc.bcc), row(S.subject, doc.subject || S.noSubject), frame], [button(S.close, () => el.close(), { kind: 'ghost' }), button(S.open, () => { el.close(); open(); }, { kind: 'primary', icon: 'send' })], { wide: true });
}
