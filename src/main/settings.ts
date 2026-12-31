import { promises as fs, readFileSync } from 'node:fs';
import type { Settings } from '../shared/types';
import { BUILT_IN, NAME } from '../shared/placeholders';

export function loadSettings(file: string, library: string, locale: string): Settings {
  const lang = locale.slice(0, 2);
  const defaults: Settings = {
    library, theme: 'system', dateFormat: locale === 'en-US' ? 'MM/dd/yyyy' : 'dd/MM/yyyy',
    language: ['it', 'fr', 'de', 'es', 'pt', 'nl', 'vi'].includes(lang) ? lang : 'en',
    font: 'Arial, Helvetica, sans-serif', fontSize: '11pt', colours: [],
    values: [
      { name: 'company_name', value: '', ask: false },
      { name: 'vat_number', value: '', ask: false },
      { name: 'recipient_name', value: '', ask: true },
    ],
  };
  try { return check({ ...defaults, ...JSON.parse(readFileSync(file, 'utf8')) as Partial<Settings> }, defaults); } catch { return defaults; }
}

export function check(s: Settings, fallback: Settings): Settings {
  const text = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v : d);
  const seen = new Set<string>(BUILT_IN);
  return {
    library: text(s.library, fallback.library),
    theme: ['system', 'dark', 'light'].includes(s.theme) ? s.theme : 'system',
    dateFormat: text(s.dateFormat, fallback.dateFormat), language: text(s.language, fallback.language),
    font: text(s.font, fallback.font), fontSize: text(s.fontSize, fallback.fontSize),
    colours: Array.isArray(s.colours) ? s.colours.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 16) : [],
    values: (Array.isArray(s.values) ? s.values : []).filter((v) => {
      if (!v || !NAME.test(v.name) || seen.has(v.name)) return false;
      seen.add(v.name);
      return true;
    }).map((v) => ({ name: v.name, value: String(v.value ?? ''), ask: !!v.ask })),
  };
}

export async function storeSettings(file: string, s: Settings): Promise<void> {
  await fs.writeFile(`${file}.tmp`, JSON.stringify(s, null, 2));
  await fs.rename(`${file}.tmp`, file);
}
