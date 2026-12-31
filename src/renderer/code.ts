import { EditorState } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands';
import { bracketMatching, codeFolding, foldGutter, foldKeymap, HighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { html } from '@codemirror/lang-html';
import { highlightSelectionMatches, search, searchKeymap, openSearchPanel } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { setSource, sourceOf } from './editor';
import { compact, indent } from './tidy';
import { h } from './dom';
import { S } from './strings';

const colours = HighlightStyle.define([
  { tag: [t.tagName, t.keyword], color: 'var(--code-tag)' }, { tag: [t.attributeName, t.propertyName], color: 'var(--code-name)' },
  { tag: [t.attributeValue, t.string, t.number, t.color, t.unit, t.atom], color: 'var(--code-value)' }, { tag: [t.angleBracket, t.punctuation, t.separator, t.comment, t.documentMeta], color: 'var(--ae-muted)' }, { tag: t.character, color: 'var(--code-name)' },
]);

/** Wrapped lines continue under their own indent. */
const hang = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(v: EditorView) { this.decorations = this.build(v); }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
  build(v: EditorView): DecorationSet {
    const marks = [];
    for (const { from, to } of v.visibleRanges) for (let at = from; at <= to;) {
      const line = v.state.doc.lineAt(at);
      const n = /^ */.exec(line.text)![0].length + 2;
      marks.push(Decoration.line({ attributes: { style: `padding-left:calc(${n}ch + 6px);text-indent:-${n}ch` } }).range(line.from));
      at = line.to + 1;
    }
    return Decoration.set(marks);
  }
}, { decorations: (p) => p.decorations });

export const codePane = h('div', { class: 'code', hidden: true, 'aria-label': S.source });
let view: EditorView | null = null;
let images: string[] = [];
let timer = 0;
let loading = false;
let pending = false;

/** Embedded images are long: show a short name for each. */
const shorten = (s: string) => s.replace(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g, (d) => { let i = images.indexOf(d); if (i < 0) i = images.push(d) - 1; return `embedded:${i + 1}`; });
const expand = (s: string) => s.replace(/embedded:(\d+)/g, (w, n: string) => images[Number(n) - 1] ?? w);

export const codeOpen = () => !!view;
export const codeFocused = () => !!view?.hasFocus;
export const codeUndo = (back: boolean) => view && (back ? undo(view) : redo(view));
export const codeSearch = () => view && openSearchPanel(view);

/** Send typed code to the message now instead of after the pause. */
export function applyCode(): void {
  window.clearTimeout(timer);
  if (!view || !pending) return;
  pending = false;
  loading = true;
  setSource(compact(expand(view.state.doc.toString())));
  loading = false;
}
/** Show the message as code. Skipped while the person types in the code. */
export function refreshCode(force = false): void {
  if (!view || loading || pending || (!force && view.hasFocus)) return;
  const text = indent(shorten(sourceOf()));
  if (text === view.state.doc.toString()) return;
  loading = true;
  const top = view.scrollDOM.scrollTop;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  view.scrollDOM.scrollTop = force ? 0 : top;
  loading = false;
}

export function toggleCode(on: boolean): void {
  if (on === !!view) return;
  if (!on) { applyCode(); view!.destroy(); view = null; images = []; codePane.hidden = true; return; }
  codePane.hidden = false;
  view = new EditorView({
    parent: codePane,
    state: EditorState.create({
      doc: indent(shorten(sourceOf())),
      extensions: [
        lineNumbers(), foldGutter(), codeFolding(), history(), drawSelection(), indentOnInput(), bracketMatching(), highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), search({ top: true }),
        html({ autoCloseTags: true, matchClosingTags: true }), syntaxHighlighting(colours), hang, EditorView.lineWrapping, EditorState.tabSize.of(2), EditorView.contentAttributes.of({ 'aria-label': S.source }),
        keymap.of([...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab, ...defaultKeymap.filter((k) => k.key !== 'Mod-Enter')]),
        EditorView.updateListener.of((u) => { if (u.docChanged && !loading) { pending = true; window.clearTimeout(timer); timer = window.setTimeout(applyCode, 250); } }),
      ],
    }),
  });
  view.focus();
}
