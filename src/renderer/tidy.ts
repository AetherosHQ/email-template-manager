/**
 * HTML for the code view. `indent` adds line breaks only where a browser and Outlook ignore them, and
 * `compact` takes them out again before the code goes back into the message.
 */
const BLOCK = new Set('address article aside blockquote body center dd div dl dt fieldset footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody td tfoot th thead tr ul caption colgroup col style'.split(' '));
const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
const EDGE = /^[ \t\r\n\f]+|[ \t\r\n\f]+$/g;
const BLANK = /^[ \t\r\n\f]*$/;
const WIDTH = 110;

const name = (n: Node) => n.nodeName.toLowerCase();
const isBlockElement = (n: Node) => n.nodeType === 1 && BLOCK.has(name(n));
/** Whether a line starts or ends at this node on the given side. Comments do not show, so they are looked through. */
const edge = (n: Node, side: 'previousSibling' | 'nextSibling', blanks = false): boolean => {
  let s = n[side];
  while (s && (s.nodeType === 8 || (blanks && s.nodeType === 3 && BLANK.test((s as Text).data)))) s = s[side];
  return !s || isBlockElement(s) || name(s) === 'br';
};
const isBlock = (n: Node) => isBlockElement(n) || (n.nodeType === 8 && (edge(n, 'previousSibling', true) || edge(n, 'nextSibling', true)));
/** Spaces count inside these, so their content stays as it is. */
const literal = (n: Node) => n.nodeType === 1 && (/^(pre|textarea|style|xmp)$/.test(name(n)) || /white-space\s*:\s*(?!normal|nowrap)/i.test((n as Element).getAttribute('style') ?? ''));
const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}`, 'text/html').body;

/** Remove spaces at the edges of lines: next to blocks and after line breaks. */
export function compact(html: string): string {
  const visit = (el: Element) => {
    if (literal(el)) return;
    for (const n of [...el.childNodes]) {
      if (n.nodeType !== 3) { if (n.nodeType === 1 && isBlock(n)) visit(n as Element); continue; }
      const t = n as Text;
      const [starts, ends] = [edge(t, 'previousSibling'), edge(t, 'nextSibling')];
      if (starts) t.data = t.data.replace(/^[ \t\r\n\f]+/, '');
      if (ends) t.data = t.data.replace(/[ \t\r\n\f]+$/, '');
      if (!t.data) t.remove();
    }
  };
  const body = parse(html);
  visit(body);
  return body.innerHTML;
}

export function indent(html: string): string {
  const out: string[] = [];
  const outer = (n: Node) => (n.nodeType === 1 ? (n as Element).outerHTML : n.nodeType === 8 ? `<!--${(n as Comment).data}-->` : (n as Text).data.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  const visit = (el: Element, depth: number) => {
    const pad = '  '.repeat(depth);
    let run = '';
    const flush = () => {
      for (const line of run.split(/(?<=<br[^>]*>)/)) { const l = line.replace(EDGE, ''); if (l) out.push(pad + l); }
      run = '';
    };
    for (const n of el.childNodes) {
      if (!isBlock(n)) { run += outer(n); continue; }
      flush();
      if (n.nodeType === 8 || literal(n)) { out.push(pad + outer(n)); continue; }
      const e = n as Element;
      const open = (e.cloneNode() as Element).outerHTML.replace(/<\/[^>]*>$/, '');
      if (VOID.has(name(e))) { out.push(pad + open); continue; }
      const close = `</${name(e)}>`;
      const inside = e.innerHTML.replace(EDGE, '');
      if (![...e.childNodes].some(isBlock) && !/<br/.test(inside) && (BLANK.test(inside) || pad.length + open.length + inside.length + close.length <= WIDTH || inside.length < 60)) { out.push(pad + open + inside + close); continue; }
      out.push(pad + open);
      visit(e, depth + 1);
      out.push(pad + close);
    }
    flush();
  };
  visit(parse(compact(html)), 0);
  return out.join('\n');
}
