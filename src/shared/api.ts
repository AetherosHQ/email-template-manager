import type { Fields, FillReport, LibraryTree, Preset, Settings, TemplateDoc, TemplateEdit } from './types';

/** Everything the window may ask for. The files side is in Rust (app/src/lib.rs); placeholders are filled here. */
/** `.emltpl` opens in Outlook for Mac, `.oft` in Outlook for Windows, `.eml` in most mail apps. */
export type ExportFormat = 'emltpl' | 'oft' | 'eml';

export interface Api {
  tree(): Promise<LibraryTree>;
  search(query: string): Promise<string[]>;
  open(path: string): Promise<{ doc: TemplateDoc; mtime: number }>;
  save(path: string, edit: TemplateEdit, mtime: number): Promise<{ path: string; mtime: number; size: number }>;
  /** Files opened from elsewhere, by their paths in the window. `save` keeps a draft of those, and `saveToFile` writes the file. */
  openDialog(): Promise<string[]>;
  /** The file a template was opened or imported from. */
  fileOf(path: string): Promise<string | null>;
  /** Write a template to that file, or to one the person chooses. Null when they choose none; `changed` when another app changed the file, and then nothing is written. */
  saveToFile(path: string, replace: boolean): Promise<{ path: string; file: string; changed?: boolean } | null>;
  closeOpened(path: string): Promise<void>;
  create(folder: string, name: string): Promise<string>;
  presets(): Promise<Preset[]>;
  /** Copy a template to the examples. Later edits to either do not touch the other. */
  addPreset(path: string): Promise<string>;
  removePreset(path: string): Promise<void>;
  createFromPreset(preset: string, folder: string, name: string): Promise<string>;
  createFolder(parent: string, name: string): Promise<string>;
  rename(path: string, name: string): Promise<string>;
  duplicate(path: string): Promise<string>;
  move(path: string, folder: string): Promise<string>;
  trash(path: string): Promise<{ undo: boolean }>;
  undoTrash(): Promise<string | null>;
  importDialog(folder: string): Promise<Imported | null>;
  /** Dropped files: [path inside the drop, base64]. */
  importData(files: [string, string][], folder: string): Promise<Imported>;
  exportItems(paths: string[], filled: boolean, answers: Record<string, string>, format: ExportFormat): Promise<{ count: number } | null>;
  report(paths: string[]): Promise<FillReport>;
  preview(path: string, answers: Record<string, string>): Promise<TemplateDoc>;
  openInOutlook(path: string, answers: Record<string, string>): Promise<'opened' | 'missing'>;
  reveal(path: string): Promise<void>;
  settings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<Settings>;
  chooseLibrary(): Promise<Settings | null>;
  using(name: string): Promise<string[]>;
  renameValue(from: string, to: string): Promise<number>;
  /** False when the person closes the dialog. */
  saveImage(name: string, data: string): Promise<boolean>;
  copyImage(png: string): Promise<void>;
  link(url: string): Promise<void>;
  fonts(): Promise<string[]>;
  allowRemote(allow: boolean): Promise<void>;
  about(): Promise<{ version: string; licences: { name: string; version: string; licence: string }[] }>;
  ready(): Promise<void>;
  title(name: string): Promise<void>;
  close(): Promise<void>;
}
export interface Imported { added: string[]; skipped: string[] }
export type Contents = [path: string, fields: Fields][];
