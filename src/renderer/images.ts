export interface Picture { src: string; width: number; height: number }

const MAX_WIDTH = 600;

const read = (blob: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
export const load = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Unreadable image')); i.src = src; });

function draw(img: HTMLImageElement, width: number, height: number, type = 'image/png', quality?: number): string {
  const c = document.createElement('canvas');
  c.width = Math.round(width);
  c.height = Math.round(height);
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL(type, quality);
}

export const isSvg = (f: File) => f.type === 'image/svg+xml' || /\.svg$/i.test(f.name);
export const isImage = (f: File) => isSvg(f) || /^image\/(png|jpeg|gif|webp|bmp|tiff|avif|heic)$/.test(f.type);

/** Size of an SVG from its own width and height, or from its viewBox. */
export function svgSize(root: Element): { w: number; h: number } {
  const units: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
  const len = (v: string | null) => { const m = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(v ?? ''); return m && units[m[2]!.toLowerCase()] ? Number(m[1]) * units[m[2]!.toLowerCase()]! : 0; };
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const ratio = box.length === 4 && box[2]! > 0 && box[3]! > 0 ? box[2]! / box[3]! : 0;
  let w = len(root.getAttribute('width'));
  let h = len(root.getAttribute('height'));
  if (w && !h) h = ratio ? w / ratio : w;
  if (h && !w) w = ratio ? h * ratio : h;
  if (!w || !h) { w = ratio ? box[2]! : 300; h = ratio ? box[3]! : 150; }
  return { w, h };
}

/** SVG to PNG: twice the shown size, at least 1,200 pixels on the longer side. */
export async function svgToPng(file: Blob): Promise<Picture> {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new Error('Not an SVG');
  const { w, h } = svgSize(root);
  const width = Math.min(w, MAX_WIDTH);
  const height = (width * h) / w;
  const scale = Math.min(4096 / Math.max(width, height), Math.max(2, 1200 / Math.max(width, height)));
  if (!root.getAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  root.setAttribute('width', String(width * scale));
  root.setAttribute('height', String(height * scale));
  const img = await load(await read(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' })));
  return { src: draw(img, width * scale, height * scale), width: Math.round(width), height: Math.round(height) };
}

/** The image as it is stored. */
export const bytesOf = (src: string): Promise<Blob> => fetch(src).then((r) => r.blob());
export async function asPng(src: string): Promise<string> { const i = await load(src); return draw(i, i.naturalWidth, i.naturalHeight); }

export async function toPicture(file: File): Promise<Picture> {
  if (isSvg(file)) return svgToPng(file);
  let src = await read(file);
  const img = await load(src);
  // Mail apps show PNG, JPEG and GIF. Everything else becomes PNG.
  if (!/^image\/(png|jpeg|gif)$/.test(file.type)) src = draw(img, img.naturalWidth, img.naturalHeight);
  const width = Math.min(img.naturalWidth, MAX_WIDTH);
  return { src, width, height: Math.round((width * img.naturalHeight) / img.naturalWidth) };
}

/** A smaller version of an image for the size it is shown at, or null when there is nothing to gain. */
export async function shrink(src: string, shownWidth: number): Promise<string | null> {
  if (!/^data:image\/(png|jpeg)/.test(src)) return null;
  const img = await load(src);
  const width = Math.min(img.naturalWidth, Math.max(1, shownWidth * 2));
  const height = (width * img.naturalHeight) / img.naturalWidth;
  const options = [draw(img, width, height)];
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, 32, 32);
  const opaque = g.getImageData(0, 0, 32, 32).data.every((v, i) => i % 4 !== 3 || v === 255);
  if (opaque) options.push(draw(img, width, height, 'image/jpeg', 0.82));
  const best = options.sort((a, b) => a.length - b.length)[0]!;
  return best.length < src.length * 0.9 ? best : null;
}
