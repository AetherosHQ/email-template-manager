// The window that opens for a new template: a blank start, the person's own examples and the ten that come with the app.
import type { Preset } from '../shared/types';
import { api } from './bridge';
import { button, confirm, fail, h, icon, iconButton, sheet } from './dom';
import { EXAMPLES, type Example } from './examples';
import { clean } from './editor';
import { S } from './strings';

const WIDTH = 640;
export type Start = { name: string; example?: Example; preset?: string };
export interface GalleryHost {
  /** The open template, which can join the examples. */
  current: { path: string; name: string } | null;
  hidden(): string[];
  hide(names: string[]): Promise<void>;
}
interface Entry { name: string; about: string; body?: string; styles?: string; start: Omit<Start, 'name'>; own?: Preset }

/** The message itself, drawn small. Its own root keeps the styles of the window out. */
export function thumb(body: string, styles = '', width = WIDTH): HTMLElement {
  const box = h('span', { class: 'thumb', 'aria-hidden': 'true' });
  const page = document.createElement('div');
  page.innerHTML = clean(body);
  page.style.cssText = `all: initial; display: block; font: 11pt Arial, sans-serif; width: ${width - 40}px; padding: 20px; background: #fff; transform-origin: 0 0;`;
  const style = document.createElement('style');
  style.textContent = `${styles}\n.ph { background: #fde3f3; color: #a8036a; padding: 0 3px; white-space: nowrap; }`;
  box.attachShadow({ mode: 'open' }).append(style, page);
  new ResizeObserver(() => { const k = box.clientWidth / Math.max(width, page.scrollWidth); page.style.transform = `translateY(${width < WIDTH ? Math.max(0, (box.clientHeight - page.offsetHeight * k) / 2) : 0}px) scale(${k})`; }).observe(box);
  return box;
}

export async function gallery(host: GalleryHost): Promise<Start | null> {
  let own: Preset[] = await api.presets();
  return new Promise((done) => {
    let result: Start | null = null;
    let entries: Entry[] = [];
    let cards: HTMLElement[] = [];
    let at = 0;
    let typed = false;
    const input = h('input', { class: 'input', id: 'new-name', value: S.untitled, oninput: () => { typed = true; } });
    const ok = () => { const name = input.value.trim(); if (name) { result = { name, ...entries[at]!.start }; el.close(); } else input.focus(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    const pickOf = (i: number) => cards[i]!.querySelector<HTMLButtonElement>('.pick')!;
    const pick = (i: number) => {
      at = i;
      cards.forEach((c, n) => { const on = n === i; c.dataset.on = String(on); const b = pickOf(n); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
      if (!typed) input.value = i ? entries[i]!.name : S.untitled;
    };
    const remove = async (i: number) => {
      const x = entries[i]!;
      try {
        if (x.own) {
          if (!await confirm(S.removeExample(x.name), S.removeExampleDetail, S.remove)) return;
          await api.removePreset(x.own.path);
          own = await api.presets();
        } else await host.hide([...host.hidden(), x.name]);
        draw(Math.max(0, at >= i ? at - 1 : at));
        pickOf(at).focus();
      } catch (e) { fail(e); }
    };
    const list = h('div', { class: 'examples', role: 'radiogroup', 'aria-label': S.newTemplate });
    const add = button('', async () => {
      try { const path = await api.addPreset(host.current!.path); own = await api.presets(); draw(1 + own.findIndex((p) => p.path === path)); cards[at]!.scrollIntoView({ block: 'nearest' }); } catch (e) { fail(e); }
    }, { icon: 'plus' });
    if (host.current) add.lastElementChild!.textContent = S.addNamed(host.current.name);
    add.hidden = !host.current;
    const restore = button(S.restoreExamples, async () => { try { await host.hide([]); draw(0); } catch (e) { fail(e); } }, { icon: 'undo', kind: 'ghost' });
    const draw = (to: number) => {
      const hidden = host.hidden();
      entries = [{ name: S.blank, about: S.blankAbout, start: {} },
        ...own.map((p) => ({ name: p.name, about: p.subject || S.yourExample, body: p.doc.body, styles: p.doc.headStyles, start: { preset: p.path }, own: p })),
        ...EXAMPLES.filter((x) => !hidden.includes(x.name)).map((x) => ({ name: x.name, about: x.about, body: x.body, start: { example: x } }))];
      cards = entries.map((x, i) => h('div', { class: 'example' },
        h('button', { type: 'button', class: 'pick', role: 'radio', onclick: () => pick(i), ondblclick: () => { pick(i); ok(); } },
          x.body === undefined ? h('span', { class: 'thumb none' }, icon('plus')) : thumb(x.body, x.styles), h('b', {}, x.name), h('small', {}, x.about)),
        x.own ? h('span', { class: 'yours' }, S.yours) : null,
        i ? iconButton('trash', S.removeExample(x.name), () => void remove(i)) : null));
      list.replaceChildren(...cards);
      restore.hidden = !hidden.length;
      pick(Math.min(to, cards.length - 1));
    };
    list.addEventListener('keydown', (e) => {
      const from = cards.findIndex((_, i) => pickOf(i) === document.activeElement);
      if (from < 0) return;
      if (e.key === 'Enter') { e.preventDefault(); ok(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && from) { e.preventDefault(); void remove(from); return; }
      const across = getComputedStyle(list).gridTemplateColumns.split(' ').length;
      const to = from + ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across }[e.key] ?? 0);
      if (to === from || !cards[to]) return;
      e.preventDefault();
      pick(to);
      pickOf(to).focus();
    });
    const el = sheet(S.newTemplate, [h('div', { class: 'gallery-head' }, h('p', { class: 'lead' }, S.startFrom), restore, add), list],
      [h('label', { htmlFor: 'new-name' }, S.name), input, button(S.cancel, () => el.close(), { kind: 'ghost' }), button(S.createTemplate, ok, { kind: 'primary' })], { class: 'gallery', onclose: () => done(result) });
    draw(0);
    input.focus();
    input.select();
  });
}
