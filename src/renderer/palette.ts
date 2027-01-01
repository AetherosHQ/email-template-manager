// The colour window: presets with names, a grid of plain colours, the person's own colours, and a free choice.
import type { OwnColour, Settings } from '../shared/types';
import { button, h, iconButton } from './dom';
import { S } from './strings';

/** [name, colour]. */
const PRESETS: [string, [string, string][]][] = [
  ['Aetheros', [['Violet', '#6d28d9'], ['Purple', '#3d1369'], ['Fuchsia', '#e0068f'], ['Indigo', '#13014e']]],
  ['Tactical', [['Burgundy', '#8e0044'], ['Navy', '#002850']]],
  ['Neutral', [['Black', '#000000'], ['Graphite', '#333333'], ['Slate', '#475569'], ['Grey', '#777777']]],
  ['Classic', [['Ocean', '#0b4f8a'], ['Forest', '#1f5c3a'], ['Teal', '#0f6b6b'], ['Brick', '#a3341f']]],
];
const PLAIN = ['#bbbbbb', '#eeeeee', '#ffffff', '#c00000', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#00897b', '#1e88e5', '#0a3d91', '#fde3f3', '#ffe9b3', '#fff59d', '#dff5e1', '#dcedff'];

let settings: () => Settings;
let save: (c: OwnColour[]) => void;
export function startPalette(get: () => Settings, store: (c: OwnColour[]) => void): void { settings = get; save = store; }

/** `pick` gets '' for no colour. */
export function colourPanel(pick: (c: string) => void, start = '#e0068f'): HTMLElement {
  const named = (name: string, c: string) => h('button', { type: 'button', class: 'named', title: `${name} ${c}`, onclick: () => pick(c) }, h('i', { style: `background:${c}` }), h('span', {}, name));
  const wheel = h('input', { type: 'color', value: start, 'aria-label': S.colour });
  const code = h('input', { class: 'input mono', value: start, maxlength: 7, 'aria-label': S.colourCode });
  const name = h('input', { class: 'input', maxlength: 40, placeholder: S.colourName, 'aria-label': S.colourName });
  const set = (c: string) => { code.value = c; if (/^#[0-9a-f]{6}$/i.test(c)) wheel.value = c; };
  const value = () => { const c = code.value.trim().replace(/^(?!#)/, '#').toLowerCase(); return /^#[0-9a-f]{6}$/.test(c) ? c : (code.focus(), null); };
  const apply = () => { const c = value(); if (c) pick(c); };
  const mine = h('div', {});
  const actions = h('div', { class: 'colour-acts' });
  /** The colour being changed: its place in the list, or -1 for a new one. */
  let editing: number | null = null;
  const edit = (i: number | null) => { editing = i; const c = i === null ? null : settings().colours[i]; name.value = c?.name ?? ''; if (c) set(c.colour); draw(); if (i !== null) { name.focus(); name.scrollIntoView({ block: 'nearest' }); } };
  const store = (c: OwnColour[]) => { save(c); edit(null); };
  const keep = () => {
    const c = value();
    if (!c || editing === null) return;
    const one = { name: name.value.trim() || c, colour: c };
    const all = settings().colours;
    store(editing < 0 ? [...all, one] : all.map((x, i) => (i === editing ? one : x)));
  };
  function draw(): void {
    const all = settings().colours;
    mine.replaceChildren(h('div', { class: 'named-grid mine' }, ...all.map((c, i) => h('div', { class: 'own' }, named(c.name, c.colour), iconButton('pencil', S.editColour(c.name), () => edit(i))))), ...(all.length ? [] : [h('small', {}, S.noColours)]));
    actions.replaceChildren(...(editing === null
      ? [h('div', { class: 'row' }, button(S.noColour, () => pick(''), { kind: 'ghost' }), ...(all.length < 40 ? [button(S.saveColour, () => edit(-1), { kind: 'ghost' })] : []))]
      : [name, h('div', { class: 'row' }, ...(editing >= 0 ? [button(S.remove, () => store(all.filter((_, i) => i !== editing)), { kind: 'ghost' })] : []), button(S.cancel, () => edit(null), { kind: 'ghost' }), button(S.keepColour, keep, { kind: 'primary' }))]));
    use.hidden = editing !== null;
  }
  const use = button(S.apply, apply);
  wheel.addEventListener('input', () => { code.value = wheel.value; });
  code.addEventListener('input', () => { if (/^#[0-9a-f]{6}$/i.test(code.value)) wheel.value = code.value; });
  for (const i of [code, name]) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (editing === null) apply(); else keep(); } });
  draw();
  return h('div', { class: 'colours' },
    ...PRESETS.flatMap(([group, list]) => [h('div', { class: 'cap' }, group), h('div', { class: 'named-grid' }, ...list.map(([n, c]) => named(n, c)))]),
    h('div', { class: 'swatches' }, ...PLAIN.map((c) => h('button', { type: 'button', class: 'swatch', style: `background:${c}`, title: c, 'aria-label': c, onclick: () => pick(c) }))),
    h('div', { class: 'cap' }, S.myColours), mine,
    h('div', { class: 'row' }, wheel, code, use), actions);
}
