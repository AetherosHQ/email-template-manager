// A full-width band whose colour stays exact. Outlook's dark mode recolours fills and text but never a picture,
// so the band is two pictures side by side: the words or the logo at a fixed size, and a plain colour that stretches.
import { load } from '../images';

export interface Band { colour: string; text: string; second: string; logo: string }

const LEFT = 24, MOST = 340, SCALE = 2;
/** Bands are drawn with the font of the messages. */
let font = 'Arial, sans-serif';
export const bandFont = (f: string) => { font = f; };

/* Logos stay on this computer. The message only has the finished picture and the name of the logo it was made with. */
const KEY = 'band-logos';
const logos = new Map<string, HTMLImageElement>();
function saved(): [string, string][] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; return Array.isArray(v) ? (v as [string, string][]).filter((x) => Array.isArray(x) && /^data:image\/png;base64,/.test(x[1])) : []; } catch { return []; } }
export const loadLogos = () => Promise.all(saved().map(async ([id, src]) => { try { logos.set(id, await load(src)); } catch { /* damaged */ } }));
export const hasLogo = (id: string) => logos.has(id);
export const lastLogo = (): string => { const id = saved().at(-1)?.[0] ?? ''; return logos.has(id) ? id : ''; };
/** Keep a logo at the size a band needs, and give its name back. */
export async function addLogo(src: string): Promise<string> {
  const i = await load(src);
  const k = Math.min(1, (260 * SCALE) / i.naturalWidth, (80 * SCALE) / i.naturalHeight);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(i.naturalWidth * k));
  c.height = Math.max(1, Math.round(i.naturalHeight * k));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(i, 0, 0, c.width, c.height);
  const small = c.toDataURL('image/png');
  let n = 5381;
  for (let j = 0; j < small.length; j++) n = ((n * 33) ^ small.charCodeAt(j)) >>> 0;
  const id = n.toString(36);
  logos.set(id, await load(small));
  try { localStorage.setItem(KEY, JSON.stringify([...saved().filter((x) => x[0] !== id), [id, small]].slice(-6))); } catch { /* full: the logo lasts until the app closes */ }
  return id;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export function band(kind: 'header' | 'footer', w: number, ink: string, b: Band, data: string): string {
  const h = kind === 'header' ? 76 : b.second ? 60 : 48;
  const size = kind === 'header' ? [19, 13] : [13, 12];
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const logo = logos.get(b.logo);
  const face = (px: number, bold: boolean) => `${bold ? 'bold ' : ''}${px}px ${font}`;
  const room = Math.min(MOST, w - 16) - LEFT - 12;
  const words = [b.text.trim(), b.second.trim()].map((t, i) => { let px = size[i]!; const measure = () => { g.font = face(px, !i); return g.measureText(t).width; }; while (px > 8 && measure() > room) px -= 0.5; return { t, px, bold: !i, width: Math.min(room, measure()) }; }).filter((x) => x.t && !(logo && x.bold));
  const mark = logo ? (() => { const k = Math.min((h - (words.length ? 40 : 28)) / logo.naturalHeight, room / logo.naturalWidth); return { w: logo.naturalWidth * k, h: logo.naturalHeight * k }; })() : null;
  const cw = Math.ceil(LEFT + Math.max(60, mark?.w ?? 0, ...words.map((x) => x.width)) + 12);
  c.width = cw * SCALE;
  c.height = h * SCALE;
  g.scale(SCALE, SCALE);
  g.fillStyle = b.colour;
  g.fillRect(0, 0, cw, h);
  const gap = 5;
  let y = (h - (mark?.h ?? 0) - words.reduce((n, x) => n + x.px * 1.15, 0) - gap * (words.length + (mark ? 1 : 0) - 1)) / 2;
  if (logo && mark) { g.imageSmoothingQuality = 'high'; g.drawImage(logo, LEFT, y, mark.w, mark.h); y += mark.h + gap; }
  g.fillStyle = ink;
  g.textBaseline = 'middle';
  for (const x of words) { g.font = face(x.px, x.bold); g.fillText(x.t, LEFT, y + x.px * 0.58, room); y += x.px * 1.15 + gap; }
  const words2 = c.toDataURL('image/png');
  c.width = c.height = 16;
  g.fillStyle = b.colour;
  g.fillRect(0, 0, 16, 16);
  const plain = c.toDataURL('image/png');
  const cell = (cls: string, x: number, src: string, alt: string) => `<td${cls} width="${x}" valign="top" style="width: ${x}px; padding: 0; vertical-align: top; font-size: 1px; line-height: 1px;"><img src="${src}" width="${x}" height="${h}" alt="${alt}" border="0" style="display: block; width: ${x}px; height: ${h}px;"></td>`;
  return `<table class="etm-band" width="${w}" cellspacing="0" cellpadding="0" border="0"${data} style="width: ${w}px; border-collapse: collapse;"><tbody><tr>${cell('', cw, words2, esc([b.text.trim() || (logo ? 'Logo' : ''), b.second.trim()].filter(Boolean).join(', ')))}${cell(' class="etm-fill"', w - cw, plain, '')}</tr></tbody></table>`;
}
