import type { CustomValue, FillReport } from './types';

export const PLACEHOLDER = /\{\{\s*([^{}<>]+?)\s*\}\}/g;
export const NAME = /^[\p{L}_][\p{L}\p{N}_-]*$/u;
export const BUILT_IN = ['today', 'now', 'day', 'month', 'year', 'week'] as const;
export const LANGUAGES: Record<string, string> = {
  en: 'English', it: 'Italiano', fr: 'Français', de: 'Deutsch', es: 'Español', pt: 'Português', nl: 'Nederlands', vi: 'Tiếng Việt',
};

export interface FillContext {
  now: Date;
  dateFormat: string;
  language: string;
  values: CustomValue[];
  /** Answers given when the template opens. They win over stored values. */
  answers?: Record<string, string>;
}

interface Parsed { name: string; offset: number; unit: 'd' | 'w' | 'm' | 'y'; format?: string; language?: string }

/** name[+N[d|w|m|y]][:format][:language], for example today+30:d MMMM yyyy:it */
export function parsePlaceholder(text: string): Parsed | null {
  const m = /^([\p{L}_][\p{L}\p{N}_-]*?)\s*(?:([+-])\s*(\d{1,4})\s*([dwmy])?)?\s*(?::([\s\S]+))?$/u.exec(text.trim());
  if (!m) return null;
  let format = m[5]?.trim();
  let language: string | undefined;
  if (format) {
    const cut = format.lastIndexOf(':');
    const tail = format.slice(cut + 1).trim();
    if (LANGUAGES[tail]) {
      language = tail;
      format = cut < 0 ? undefined : format.slice(0, cut).trim();
    }
  }
  return { name: m[1]!, offset: m[3] ? Number(m[2] + m[3]) : 0, unit: (m[4] as Parsed['unit']) ?? 'd', format: format || undefined, language };
}

export function shiftDate(date: Date, n: number, unit: Parsed['unit']): Date {
  const d = new Date(date);
  if (unit === 'd') d.setDate(d.getDate() + n);
  else if (unit === 'w') d.setDate(d.getDate() + n * 7);
  else {
    // Keep to the last day of a shorter month: 31 January + 1m is 28 February.
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + (unit === 'm' ? n : n * 12));
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  }
  return d;
}

export function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}

export function formatDate(d: Date, format: string, language: string): string {
  const names = (o: Intl.DateTimeFormatOptions, type: 'month' | 'weekday') =>
    new Intl.DateTimeFormat(language, o).formatToParts(d).find((p) => p.type === type)?.value ?? '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return format.replace(/'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|EEEE|EEE|dd|d|HH|H|hh|h|mm|ss|a/g, (t, quoted?: string) => {
    switch (t) {
      case 'yyyy': return String(d.getFullYear());
      case 'yy': return pad(d.getFullYear() % 100);
      case 'MMMM': return names({ day: 'numeric', month: 'long' }, 'month');
      case 'MMM': return names({ day: 'numeric', month: 'short' }, 'month');
      case 'MM': return pad(d.getMonth() + 1);
      case 'M': return String(d.getMonth() + 1);
      case 'EEEE': return names({ weekday: 'long' }, 'weekday');
      case 'EEE': return names({ weekday: 'short' }, 'weekday');
      case 'dd': return pad(d.getDate());
      case 'd': return String(d.getDate());
      case 'HH': return pad(d.getHours());
      case 'H': return String(d.getHours());
      case 'hh': return pad(d.getHours() % 12 || 12);
      case 'h': return String(d.getHours() % 12 || 12);
      case 'mm': return pad(d.getMinutes());
      case 'ss': return pad(d.getSeconds());
      case 'a': return d.getHours() < 12 ? 'AM' : 'PM';
      default: return quoted ?? t;
    }
  });
}

/** The value of one placeholder, or null when there is none. */
export function resolve(text: string, ctx: FillContext): string | null {
  const answer = ctx.answers?.[text] ?? ctx.answers?.[parsePlaceholder(text)?.name ?? ''];
  if (answer !== undefined) return answer;
  const p = parsePlaceholder(text);
  if (!p) return null;
  const d = shiftDate(ctx.now, p.offset, p.unit);
  const lang = p.language ?? ctx.language;
  switch (p.name) {
    case 'today': return formatDate(d, p.format ?? ctx.dateFormat, lang);
    case 'now': return formatDate(ctx.now, p.format ?? 'HH:mm', lang);
    case 'day': return formatDate(d, p.format ?? 'EEEE', lang);
    case 'month': return formatDate(d, p.format ?? 'MMMM', lang);
    case 'year': return formatDate(d, p.format ?? 'yyyy', lang);
    case 'week': return String(isoWeek(d));
  }
  const custom = ctx.values.find((v) => v.name === p.name);
  return custom && custom.value !== '' ? custom.value : null;
}

export function findPlaceholders(...texts: string[]): string[] {
  const found = new Set<string>();
  for (const t of texts) for (const m of decodeBraces(t).matchAll(PLACEHOLDER)) found.add(unescapeHtml(m[1]!));
  return [...found];
}

export function report(names: string[], ctx: FillContext): FillReport {
  const used = new Set(names.map((n) => parsePlaceholder(n)?.name ?? n));
  const ask = ctx.values.filter((v) => v.ask && used.has(v.name));
  const missing = names.filter((n) => {
    const name = parsePlaceholder(n)?.name ?? n;
    return !ask.some((v) => v.name === name) && resolve(n, ctx) === null;
  });
  return { missing: [...new Set(missing.map((n) => parsePlaceholder(n)?.name ?? n))], ask };
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function unescapeHtml(s: string): string {
  return s.replace(/&nbsp;|\u00a0/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}
/** Links saved by other editors can hold the braces percent-encoded. */
function decodeBraces(html: string): string {
  return html.replace(/%7B%7B(.*?)%7D%7D/gi, (whole, inner: string) => {
    try { return `{{${decodeURIComponent(inner)}}}`; } catch { return whole; }
  });
}

/** Fill a header field. Unknown placeholders stay as written. */
export function fillText(text: string, ctx: FillContext): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => resolve(name, ctx)?.replace(/\s*[\r\n]+\s*/g, ' ') ?? whole);
}

/** Fill an HTML document: values are escaped, line breaks become <br>, values inside links are URL-encoded. */
export function fillHtml(html: string, ctx: FillContext): string {
  return html.replace(/<!--[\s\S]*?-->|<(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/g, (piece) => {
    if (piece.startsWith('<!--')) return piece;
    if (!piece.startsWith('<')) {
      return piece.replace(PLACEHOLDER, (whole, name: string) => {
        const v = resolve(unescapeHtml(name), ctx);
        return v === null ? whole : escapeHtml(v).replace(/\r?\n/g, '<br>');
      });
    }
    return decodeBraces(piece).replace(/([\w:-]+)(\s*=\s*)("[^"]*"|'[^']*')/g, (_w, attr: string, eq: string, raw: string) => {
      const inner = raw.slice(1, -1);
      const link = /^(href|src)$/i.test(attr);
      const filled = inner.replace(PLACEHOLDER, (whole, name: string, at: number) => {
        const v = resolve(unescapeHtml(name), ctx);
        if (v === null) return whole;
        return escapeHtml(link && at > 0 && !/^mailto:$/i.test(inner.slice(0, at)) ? encodeURIComponent(v) : v).replace(/'/g, '&#39;');
      });
      return attr + eq + raw[0] + filled + raw[0];
    });
  });
}

/** Rename a custom value inside a text, keeping any format after the name. */
export function renameIn(text: string, from: string, to: string): string {
  return text.replace(PLACEHOLDER, (whole, inner: string) => {
    const p = parsePlaceholder(unescapeHtml(inner));
    return p?.name === from ? `{{${to}${inner.trim().slice(from.length)}}}` : whole;
  });
}
