import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import type { LibraryTree, TemplateDoc, TemplateEdit, TemplateInfo } from '../shared/types';
import { findPlaceholders, renameIn } from '../shared/placeholders';
import { applyEdit, buildMail, emptyMail, htmlToText, parseMail, toDoc } from './mime';

export const EXT = '.emltpl';
const isTemplate = (name: string) => name.toLowerCase().endsWith(EXT) && !name.startsWith('.');

/** A name that is valid on both macOS and Windows. */
export function safeName(name: string): string {
  const clean = name.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '').slice(0, 120).trim();
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean}_` : clean;
}

/** All paths handed in and out are relative to the library folder and use forward slashes. */
export class Library {
  private cache = new Map<string, { mtime: number; subject: string; text: string }>();
  constructor(public root: string) {}

  abs(rel: string): string {
    const full = path.resolve(this.root, rel);
    if (full !== path.resolve(this.root) && !full.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Outside the library');
    return full;
  }
  private rel(full: string): string { return path.relative(this.root, full).split(path.sep).join('/'); }

  async tree(): Promise<LibraryTree> {
    await fs.mkdir(this.root, { recursive: true });
    const folders: string[] = [];
    const templates: TemplateInfo[] = [];
    const seen = new Set<string>();
    const walk = async (dir: string): Promise<void> => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory() && !e.name.startsWith('.')) { folders.push(this.rel(full)); await walk(full); }
        else if (e.isFile() && isTemplate(e.name)) {
          const st = await fs.stat(full).catch(() => null);
          if (!st) continue;
          const rel = this.rel(full);
          seen.add(rel);
          let hit = this.cache.get(rel);
          if (!hit || hit.mtime !== st.mtimeMs) {
            const mail = parseMail(await fs.readFile(full));
            hit = { mtime: st.mtimeMs, subject: mail.subject, text: [mail.subject, htmlToText(mail.html)].join('\n').toLocaleLowerCase() };
            this.cache.set(rel, hit);
          }
          const folder = path.posix.dirname(rel);
          templates.push({ path: rel, name: e.name.slice(0, -EXT.length), folder: folder === '.' ? '' : folder, subject: hit.subject, mtime: st.mtimeMs, size: st.size });
        }
      }
    };
    await walk(this.root);
    for (const k of this.cache.keys()) if (!seen.has(k)) this.cache.delete(k);
    const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    folders.sort(byName.compare);
    templates.sort((a, b) => byName.compare(a.name, b.name));
    return { root: this.root, folders, templates };
  }

  /** Paths of templates whose name, subject or text holds every word. */
  search(query: string): string[] {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return [...this.cache].filter(([p, c]) => words.every((w) => c.text.includes(w) || path.posix.basename(p, EXT).toLocaleLowerCase().includes(w))).map(([p]) => p);
  }

  private free(dir: string, name: string, ext: string): string {
    let full = path.join(dir, name + ext);
    for (let i = 2; existsSync(full); i++) full = path.join(dir, `${name} ${i}${ext}`);
    return full;
  }

  /** Write beside the target, then swap, so an interrupted save never damages a template. */
  private async write(full: string, data: Buffer): Promise<number> {
    const tmp = path.join(path.dirname(full), `.${path.basename(full)}.${process.pid}.tmp`);
    try {
      await fs.writeFile(tmp, data);
      await fs.rename(tmp, full);
    } catch (e) { await fs.rm(tmp, { force: true }); throw e; }
    return (await fs.stat(full)).mtimeMs;
  }

  readRaw(rel: string): Promise<Buffer> { return fs.readFile(this.abs(rel)); }

  async open(rel: string): Promise<{ doc: TemplateDoc; mtime: number }> {
    const full = this.abs(rel);
    const { mtimeMs } = await fs.stat(full);
    return { doc: toDoc(parseMail(await fs.readFile(full))), mtime: mtimeMs };
  }

  /** Save an edit. When the file changed on disk since it was opened, the edit goes to a copy instead. */
  async save(rel: string, edit: TemplateEdit, mtime: number): Promise<{ path: string; mtime: number; size: number }> {
    let full = this.abs(rel);
    const st = await fs.stat(full).catch(() => null);
    const mail = st ? parseMail(await fs.readFile(full)) : emptyMail();
    if (st && st.mtimeMs !== mtime) full = this.free(path.dirname(full), `${path.basename(full, EXT)} (my edits)`, EXT);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const data = buildMail(applyEdit(mail, edit));
    return { path: this.rel(full), mtime: await this.write(full, data), size: data.length };
  }

  async create(folder: string, name: string, html = ''): Promise<string> {
    const full = this.free(this.abs(folder), safeName(name) || 'Untitled', EXT);
    await this.write(full, buildMail({ ...emptyMail(), html }));
    return this.rel(full);
  }

  async createFolder(parent: string, name: string): Promise<string> {
    const full = this.free(this.abs(parent), safeName(name) || 'New folder', '');
    await fs.mkdir(full, { recursive: true });
    return this.rel(full);
  }

  async rename(rel: string, name: string): Promise<string> {
    const full = this.abs(rel);
    const ext = isTemplate(path.basename(full)) && (await fs.stat(full)).isFile() ? EXT : '';
    const clean = safeName(name);
    if (!clean || clean + ext === path.basename(full)) return rel;
    const plain = path.join(path.dirname(full), clean + ext);
    // A change of capitals only is the same file on macOS and Windows.
    const to = plain.toLowerCase() === full.toLowerCase() ? plain : this.free(path.dirname(full), clean, ext);
    await fs.rename(full, to);
    return this.rel(to);
  }

  async duplicate(rel: string): Promise<string> {
    const full = this.abs(rel);
    const to = this.free(path.dirname(full), `${path.basename(full, EXT)} copy`, EXT);
    await fs.copyFile(full, to);
    return this.rel(to);
  }

  async move(rel: string, folder: string): Promise<string> {
    const full = this.abs(rel);
    const dir = this.abs(folder);
    if (path.dirname(full) === dir) return rel;
    if (dir === full || dir.startsWith(full + path.sep)) throw new Error('A folder cannot move into itself');
    const ext = (await fs.stat(full)).isFile() ? EXT : '';
    const to = this.free(dir, path.basename(full, ext), ext);
    await fs.rename(full, to);
    return this.rel(to);
  }

  /** Bring files and folders in. Folders keep their structure; other file types are skipped. */
  async importPaths(sources: string[], folder: string): Promise<{ added: string[]; skipped: string[] }> {
    const added: string[] = [];
    const skipped: string[] = [];
    const visit = async (src: string, dir: string, top: boolean): Promise<void> => {
      const st = await fs.stat(src);
      const base = path.basename(src);
      if (st.isDirectory()) {
        if (path.resolve(this.root).startsWith(path.resolve(src))) { skipped.push(base); return; }
        const entries = await fs.readdir(src);
        const to = this.free(dir, safeName(base) || 'Folder', '');
        await fs.mkdir(to, { recursive: true });
        for (const e of entries) if (!e.startsWith('.')) await visit(path.join(src, e), to, false);
      } else if (/\.(emltpl|eml)$/i.test(base)) {
        const raw = await fs.readFile(src);
        const name = safeName(base.replace(/\.[^.]+$/, '')) || 'Untitled';
        const to = this.free(dir, name, EXT);
        await this.write(to, /\.eml$/i.test(base) ? buildMail(parseMail(raw)) : raw);
        added.push(this.rel(to));
      } else if (top || !base.startsWith('.')) skipped.push(base);
    };
    for (const s of sources) await visit(s, this.abs(folder), true);
    return { added, skipped };
  }

  /** Which templates use a custom value. */
  async using(name: string): Promise<string[]> {
    const { templates } = await this.tree();
    const hits: string[] = [];
    for (const t of templates) {
      const m = parseMail(await this.readRaw(t.path));
      const used = findPlaceholders(m.subject, m.to, m.cc, m.bcc, m.html);
      if (used.some((p) => renameIn(`{{${p}}}`, name, '\u0001') !== `{{${p}}}`)) hits.push(t.path);
    }
    return hits;
  }

  async renameValue(from: string, to: string): Promise<number> {
    const hits = await this.using(from);
    for (const rel of hits) {
      const m = parseMail(await this.readRaw(rel));
      for (const k of ['subject', 'to', 'cc', 'bcc', 'html'] as const) m[k] = renameIn(m[k], from, to);
      await this.write(this.abs(rel), buildMail(m));
    }
    return hits.length;
  }
}
