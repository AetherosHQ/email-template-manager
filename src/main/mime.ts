import { randomBytes, createHash } from 'node:crypto';
import type { Mail, MailPart, TemplateDoc, TemplateEdit } from '../shared/types';

/* ── Reading ─────────────────────────────────────────────────────────── */

interface Entity { headers: [string, string][]; body: Buffer }

function splitEntity(raw: Buffer): Entity {
  const text = raw.toString('latin1');
  const m = /\r?\n\r?\n/.exec(text);
  const end = text.startsWith('\n') || text.startsWith('\r\n') ? 0 : m ? m.index : text.length;
  const bodyStart = end === 0 ? (text.startsWith('\r\n') ? 2 : 1) : m ? m.index + m[0].length : text.length;
  const headers: [string, string][] = [];
  for (const line of raw.subarray(0, end).toString('utf8').split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1]![1] += '\r\n' + line;
    else {
      const colon = line.indexOf(':');
      if (colon > 0) headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
    }
  }
  return { headers, body: raw.subarray(bodyStart) };
}

const unfold = (v: string) => v.replace(/\r?\n[ \t]+/g, ' ');
const header = (e: Entity, name: string) => {
  const h = e.headers.find(([k]) => k.toLowerCase() === name);
  return h ? unfold(h[1]) : '';
};

function decodeCharset(data: Buffer, charset: string): string {
  try { return new TextDecoder(charset || 'utf-8').decode(data); } catch { return data.toString('utf8'); }
}

function decodeQp(text: string): Buffer {
  const out: number[] = [];
  const s = text.replace(/[ \t]+(?=\r?\n|$)/g, '').replace(/=\r?\n/g, '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(s.charCodeAt(i));
  }
  return Buffer.from(out);
}

export function decodeWords(value: string): string {
  type Run = { charset: string; data: Buffer };
  const flush = (r: Run | null) => (r ? decodeCharset(r.data, r.charset) : '');
  let out = '';
  let run: Run | null = null;
  let last = 0;
  // Neighbouring encoded words are joined as bytes first: a character may be split between them.
  for (const m of value.matchAll(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi)) {
    const between = value.slice(last, m.index);
    const data = m[2]!.toLowerCase() === 'b' ? Buffer.from(m[3]!, 'base64') : decodeQp(m[3]!.replace(/_/g, ' ').replace(/ $/g, '=20'));
    if (run && !between.trim() && run.charset.toLowerCase() === m[1]!.toLowerCase()) run.data = Buffer.concat([run.data, data]);
    else {
      out += flush(run) + (run && !between.trim() ? '' : between);
      run = { charset: m[1]!, data };
    }
    last = m.index + m[0].length;
  }
  return out + flush(run) + value.slice(last);
}

function params(value: string): { type: string; p: Record<string, string> } {
  const p: Record<string, string> = {};
  const type = value.split(';')[0]!.trim().toLowerCase();
  const pieces: Record<string, { n: number; v: string; ext: boolean }[]> = {};
  for (const m of value.matchAll(/;\s*([\w-]+)(?:\*(\d+))?(\*)?\s*=\s*("(?:\\.|[^"\\])*"|[^;]*)/g)) {
    let v = m[4]!.trim();
    if (v.startsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, '$1');
    (pieces[m[1]!.toLowerCase()] ??= []).push({ n: Number(m[2] ?? 0), v, ext: !!m[3] });
  }
  for (const [k, list] of Object.entries(pieces)) {
    const ext = list.filter((x) => x.ext);
    if (!ext.length) { p[k] = decodeWords(list.sort((a, b) => a.n - b.n).map((x) => x.v).join('')); continue; }
    const joined = (list.some((x) => x.n > 0) ? list : ext).sort((a, b) => a.n - b.n).map((x) => x.v).join('');
    const parts = /^([^']*)'[^']*'([\s\S]*)$/.exec(joined);
    const bytes = Buffer.from((parts?.[2] ?? joined).replace(/%([0-9a-f]{2})/gi, (_w, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    p[k] = decodeCharset(bytes, parts?.[1] ?? 'utf-8');
  }
  return { type, p };
}

function splitMultipart(body: Buffer, boundary: string): Buffer[] {
  const text = body.toString('latin1');
  const esc = boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const marks = [...text.matchAll(new RegExp(`(^|\\r?\\n)--${esc}(--)?[ \\t]*(?=\\r?\\n|$)`, 'g'))];
  const parts: Buffer[] = [];
  marks.forEach((m, i) => {
    if (m[2]) return;
    let start = m.index + m[0].length;
    start += text.startsWith('\r\n', start) ? 2 : 1;
    parts.push(body.subarray(start, Math.max(start, marks[i + 1]?.index ?? text.length)));
  });
  return parts;
}

const MANAGED = new Set(['subject', 'to', 'cc', 'bcc', 'mime-version', 'x-unsent', 'date', 'message-id']);

export function parseMail(raw: Buffer): Mail {
  const text = raw.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? raw.subarray(3) : raw;
  const top = splitEntity(text);
  const mail: Mail = { subject: '', to: '', cc: '', bcc: '', html: '', inline: [], attachments: [], extraHeaders: [] };
  mail.subject = decodeWords(header(top, 'subject'));
  for (const k of ['to', 'cc', 'bcc'] as const) mail[k] = decodeWords(header(top, k));
  mail.extraHeaders = top.headers
    .filter(([k]) => !MANAGED.has(k.toLowerCase()) && !k.toLowerCase().startsWith('content-'))
    .map(([k, v]) => `${k}: ${v}`);

  let plain = '';
  const visit = (e: Entity) => {
    const ct = params(header(e, 'content-type') || 'text/plain');
    if (ct.type.startsWith('multipart/') && ct.p.boundary) {
      for (const part of splitMultipart(e.body, ct.p.boundary)) visit(splitEntity(part));
      return;
    }
    const cte = header(e, 'content-transfer-encoding').toLowerCase();
    const data = cte === 'base64' ? Buffer.from(e.body.toString('latin1'), 'base64') : cte === 'quoted-printable' ? decodeQp(e.body.toString('latin1')) : e.body;
    const cd = params(header(e, 'content-disposition'));
    const attached = cd.type === 'attachment';
    if (!attached && ct.type === 'text/html' && !mail.html) { mail.html = decodeCharset(data, ct.p.charset ?? ''); return; }
    if (!attached && ct.type === 'text/plain' && !cd.p.filename && !plain) { plain = decodeCharset(data, ct.p.charset ?? ''); return; }
    mail.attachments.push({
      cid: header(e, 'content-id').replace(/^<|>$/g, '') || undefined,
      filename: cd.p.filename ?? ct.p.name ?? 'attachment',
      mime: ct.type || 'application/octet-stream',
      data: Buffer.from(data),
    });
  };
  visit(top);

  if (!mail.html) mail.html = plain.trim() ? plain.trim().split(/\r?\n/).map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;') || '<br>'}</p>`).join('\n') : '';
  const used = (p: MailPart) => !!p.cid && cidPattern(p.cid).test(mail.html);
  mail.inline = mail.attachments.filter(used);
  mail.attachments = mail.attachments.filter((p) => !used(p));
  return mail;
}

function cidPattern(cid: string): RegExp {
  const forms = [...new Set([cid, encodeURIComponent(cid), cid.replace(/&/g, '&amp;')])].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`cid:(?:${forms.join('|')})(?=["'\\s)&]|$)`, 'gi');
}

/* ── Writing ─────────────────────────────────────────────────────────── */

const ascii = (s: string) => /^[\x20-\x7e]*$/.test(s);

function encodeWords(s: string): string {
  if (ascii(s) && !s.includes('=?')) return s;
  const words: string[] = [];
  let chunk = '';
  for (const ch of s) {
    if (Buffer.byteLength(chunk + ch) > 42) { words.push(chunk); chunk = ''; }
    chunk += ch;
  }
  words.push(chunk);
  return words.map((w) => `=?utf-8?B?${Buffer.from(w).toString('base64')}?=`).join('\r\n ');
}

function encodeAddresses(value: string): string {
  const list = value.match(/(?:"[^"]*"|[^",;])+/g)?.map((a) => a.trim()).filter(Boolean) ?? [];
  return list.map((a) => {
    const m = /^(.*?)\s*<([^<>]*)>$/.exec(a);
    if (!m || ascii(m[1]!)) return a;
    return `${encodeWords(m[1]!.replace(/^"|"$/g, ''))} <${m[2]}>`;
  }).join(',\r\n ');
}

function encodeQp(text: string): string {
  return text.replace(/\r\n|\r/g, '\n').split('\n').map((line) => {
    let out = '';
    let width = 0;
    const bytes = Buffer.from(line);
    bytes.forEach((b, i) => {
      const last = i === bytes.length - 1;
      const plain = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last);
      const t = plain ? String.fromCharCode(b) : '=' + b.toString(16).toUpperCase().padStart(2, '0');
      if (width + t.length > 75) { out += '=\r\n'; width = 0; }
      out += t;
      width += t.length;
    });
    return out;
  }).join('\r\n');
}

const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", euro: '€', copy: '©', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•' };

export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>\s*/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/t[dh]>\s*/gi, '\t')
    .replace(/<\/(p|div|h[1-6]|ul|ol|table|blockquote)>\s*/gi, '\n\n')
    .replace(/<\/tr>\s*/gi, '\n')
    .replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g, '')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (w, d?: string, h?: string, n?: string) =>
      d || h ? String.fromCodePoint(Math.min(d ? Number(d) : parseInt(h!, 16), 0x10ffff)) : NAMED[n!.toLowerCase()] ?? w)
    .replace(/[ \u00a0]*\t[ \u00a0]*(\n|$)/g, '$1')
    .replace(/[ \u00a0]+\n/g, '\n').replace(/\n[ \u00a0]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function fileParam(name: string, value: string): string {
  const clean = value.replace(/[\r\n]/g, ' ');
  if (ascii(clean)) return `${name}="${clean.replace(/["\\]/g, '\\$&')}"`;
  return `${name}*=utf-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`;
}

function partBytes(p: MailPart, inline: boolean): string {
  return [
    `Content-Type: ${p.mime}; ${fileParam('name', p.filename)}`,
    'Content-Transfer-Encoding: base64',
    ...(p.cid ? [`Content-ID: <${p.cid}>`] : []),
    `Content-Disposition: ${inline ? 'inline' : 'attachment'}; ${fileParam('filename', p.filename)}`,
    '',
    p.data.toString('base64').replace(/.{76}(?=.)/g, '$&\r\n'),
  ].join('\r\n');
}

function multipart(subtype: string, parts: string[]): string {
  const b = `=_${randomBytes(12).toString('hex')}`;
  return `Content-Type: multipart/${subtype}; boundary="${b}"\r\n\r\n${parts.map((p) => `--${b}\r\n${p}\r\n`).join('')}--${b}--\r\n`;
}

export function buildMail(mail: Mail, date = new Date()): Buffer {
  const textPart = (type: string, body: string) => `Content-Type: text/${type}; charset="utf-8"\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${encodeQp(body)}`;
  let html = textPart('html', mail.html);
  if (mail.inline.length) html = multipart('related', [html, ...mail.inline.map((p) => partBytes(p, true))]);
  let content = multipart('alternative', [textPart('plain', htmlToText(mail.html)), html]);
  if (mail.attachments.length) content = multipart('mixed', [content, ...mail.attachments.map((p) => partBytes(p, false))]);
  const clean = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  const head = [
    `Subject: ${encodeWords(clean(mail.subject))}`,
    ...(['to', 'cc', 'bcc'] as const).filter((k) => mail[k].trim()).map((k) => `${k[0]!.toUpperCase()}${k.slice(1)}: ${encodeAddresses(clean(mail[k]))}`),
    'X-Unsent: 1',
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    ...mail.extraHeaders,
    'MIME-Version: 1.0',
  ];
  return Buffer.from(`${head.join('\r\n')}\r\n${content}`, 'utf8');
}

/* ── Between the file and the editor ─────────────────────────────────── */

const BODY = /<body\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)(?:<\/body\s*>|$)/i;

function splitHtml(html: string): { before: string; attrs: string; body: string; after: string } {
  const m = BODY.exec(html);
  if (m) {
    const at = m.index;
    const open = html.slice(at).indexOf('>', 5 + m[1]!.length) + at + 1;
    return { before: html.slice(0, at), attrs: m[1]!, body: m[2]!, after: html.slice(open + m[2]!.length) };
  }
  if (/<html\b/i.test(html)) html = html.replace(/<head\b[\s\S]*?<\/head\s*>/i, '').replace(/<\/?html\b[^>]*>|<!doctype[^>]*>/gi, '');
  return { before: '<!DOCTYPE html>\r\n<html>\r\n<head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"></head>\r\n', attrs: '', body: html, after: '</body>\r\n</html>' };
}

export function toDoc(mail: Mail): TemplateDoc {
  const { before, attrs, body } = splitHtml(mail.html);
  let shown = body;
  for (const p of mail.inline) shown = shown.replace(cidPattern(p.cid!), () => `data:${p.mime};base64,${p.data.toString('base64')}`);
  return {
    subject: mail.subject, to: mail.to, cc: mail.cc, bcc: mail.bcc,
    body: shown,
    headStyles: [...before.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((m) => m[1]!.replace(/<!--|-->/g, '')).join('\n'),
    bodyStyle: (/\bstyle\s*=\s*"([^"]*)"/i.exec(attrs) ?? /\bstyle\s*=\s*'([^']*)'/i.exec(attrs))?.[1]?.replace(/&quot;/g, "'") ?? '',
    attachments: mail.attachments.map((a) => ({ filename: a.filename, size: a.data.length })),
  };
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/x-icon': 'ico' };

/** Put an edited body back into the message. Images become attached parts, and unchanged ones keep their name. */
export function applyEdit(mail: Mail, edit: TemplateEdit): Mail {
  const { before, attrs, after } = splitHtml(mail.html);
  const known = new Map(mail.inline.map((p) => [createHash('sha1').update(p.data).digest('hex'), p]));
  const inline = new Map<string, MailPart>();
  const body = edit.body.replace(/data:(image\/[\w.+-]+)(?:;[\w=-]+)*;base64,([A-Za-z0-9+/=\s]+?)(?=["')&]|$)/g, (_w, mime: string, b64: string) => {
    const data = Buffer.from(b64, 'base64');
    const hash = createHash('sha1').update(data).digest('hex');
    let part = inline.get(hash) ?? known.get(hash);
    if (!part) part = { cid: `${hash.slice(0, 16)}@email-template-manager`, filename: `image-${hash.slice(0, 6)}.${EXT[mime] ?? mime.split('/')[1]!.replace(/[^\w]/g, '')}`, mime, data };
    inline.set(hash, part);
    return `cid:${part.cid}`;
  });
  return {
    ...mail,
    subject: edit.subject, to: edit.to, cc: edit.cc, bcc: edit.bcc,
    html: `${before}<body${attrs}>${body}${after}`,
    inline: [...inline.values()],
  };
}

export function emptyMail(): Mail {
  return { subject: '', to: '', cc: '', bcc: '', html: '', inline: [], attachments: [], extraHeaders: [] };
}
