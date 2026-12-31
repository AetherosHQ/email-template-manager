// The window that opens for a new template: a blank start and ten examples, drawn as they will look.
import { button, h, icon, sheet } from './dom';
import { EXAMPLES, type Example } from './examples';
import { chipify } from './editor';
import { S } from './strings';

const WIDTH = 640;

/** The message itself, drawn small. Its own root keeps the styles of the window out. */
function thumb(example: Example): HTMLElement {
  const box = h('span', { class: 'thumb', 'aria-hidden': 'true' });
  const page = document.createElement('div');
  page.innerHTML = example.body;
  chipify(page);
  page.style.cssText = `all: initial; display: block; width: ${WIDTH - 40}px; padding: 20px; background: #fff; transform-origin: 0 0;`;
  const style = document.createElement('style');
  style.textContent = '.ph { background: #fde3f3; color: #a8036a; padding: 0 3px; white-space: nowrap; }';
  box.attachShadow({ mode: 'open' }).append(style, page);
  new ResizeObserver(() => { page.style.transform = `scale(${box.clientWidth / WIDTH})`; }).observe(box);
  return box;
}

export function gallery(): Promise<{ name: string; example: Example | null } | null> {
  return new Promise((done) => {
    let result: { name: string; example: Example | null } | null = null;
    let picked: Example | null = null;
    let typed = false;
    const input = h('input', { class: 'input', id: 'new-name', value: S.untitled, oninput: () => { typed = true; } });
    const ok = () => { const name = input.value.trim(); if (name) { result = { name, example: picked }; el.close(); } else input.focus(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    const cards = [null, ...EXAMPLES].map((x) => h('button', { type: 'button', class: 'example', role: 'radio', onclick: () => pick(x), ondblclick: () => { pick(x); ok(); } },
      x ? thumb(x) : h('span', { class: 'thumb none' }, icon('plus')), h('b', {}, x?.name ?? S.blank), h('small', {}, x?.about ?? S.blankAbout)));
    const pick = (x: Example | null) => {
      picked = x;
      cards.forEach((c, i) => { const on = (EXAMPLES[i - 1] ?? null) === x; c.setAttribute('aria-checked', String(on)); c.tabIndex = on ? 0 : -1; });
      if (!typed) input.value = x?.name ?? S.untitled;
    };
    const list = h('div', { class: 'examples', role: 'radiogroup', 'aria-label': S.newTemplate }, ...cards);
    list.addEventListener('keydown', (e) => {
      const at = cards.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Enter' && at >= 0) { e.preventDefault(); ok(); return; }
      const across = getComputedStyle(list).gridTemplateColumns.split(' ').length;
      const to = at + ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across }[e.key] ?? 0);
      if (at < 0 || to === at || !cards[to]) return;
      e.preventDefault();
      pick(EXAMPLES[to - 1] ?? null);
      cards[to]!.focus();
    });
    const el = sheet(S.newTemplate, [h('p', { class: 'lead' }, S.startFrom), list],
      [h('label', { htmlFor: 'new-name' }, S.name), input, button(S.cancel, () => el.close(), { kind: 'ghost' }), button(S.createTemplate, ok, { kind: 'primary' })], { class: 'gallery', onclose: () => done(result) });
    pick(null);
    input.select();
  });
}
