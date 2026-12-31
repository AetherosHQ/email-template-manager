import type { Settings } from './types';
import { BUILT_IN, LANGUAGES, NAME } from './placeholders';

/** Fill gaps and drop anything that is not valid, so a damaged settings file never stops the app. */
export function readSettings(raw: Partial<Settings>, locale: string): Settings {
  const text = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v : d);
  const lang = locale.slice(0, 2);
  const seen = new Set<string>(BUILT_IN);
  const values = Array.isArray(raw.values) ? raw.values : [{ name: 'company_name', value: '', ask: false }, { name: 'vat_number', value: '', ask: false }, { name: 'recipient_name', value: '', ask: true }];
  return {
    library: text(raw.library, ''),
    theme: raw.theme === 'dark' || raw.theme === 'light' ? raw.theme : 'system',
    dateFormat: text(raw.dateFormat, locale === 'en-US' ? 'MM/dd/yyyy' : 'dd/MM/yyyy'),
    language: text(raw.language, LANGUAGES[lang] ? lang : 'en'),
    font: text(raw.font, 'Arial, Helvetica, sans-serif'),
    fontSize: text(raw.fontSize, '11pt'),
    colours: Array.isArray(raw.colours) ? raw.colours.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 16) : [],
    hiddenExamples: Array.isArray(raw.hiddenExamples) ? raw.hiddenExamples.filter((n) => typeof n === 'string') : [],
    values: values.filter((v) => {
      if (!v || !NAME.test(v.name) || seen.has(v.name)) return false;
      seen.add(v.name);
      return true;
    }).map((v) => ({ name: v.name, value: String(v.value ?? ''), ask: !!v.ask })),
  };
}
