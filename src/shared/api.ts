import type { FillReport, LibraryTree, Settings, TemplateDoc, TemplateEdit } from './types';

/** Everything the window may ask of the main process. */
export interface Api {
  tree(): Promise<LibraryTree>;
  search(query: string): Promise<string[]>;
  open(path: string): Promise<{ doc: TemplateDoc; mtime: number }>;
  save(path: string, edit: TemplateEdit, mtime: number): Promise<{ path: string; mtime: number; size: number }>;
  create(folder: string, name: string): Promise<string>;
  createFolder(parent: string, name: string): Promise<string>;
  rename(path: string, name: string): Promise<string>;
  duplicate(path: string): Promise<string>;
  move(path: string, folder: string): Promise<string>;
  trash(path: string): Promise<{ undo: boolean }>;
  undoTrash(): Promise<string | null>;
  importDialog(folder: string): Promise<{ added: string[]; skipped: string[] } | null>;
  importPaths(paths: string[], folder: string): Promise<{ added: string[]; skipped: string[] }>;
  exportItems(paths: string[], filled: boolean, answers: Record<string, string>): Promise<{ count: number } | null>;
  report(paths: string[]): Promise<FillReport>;
  preview(path: string, answers: Record<string, string>): Promise<{ doc: TemplateDoc }>;
  openInOutlook(path: string, answers: Record<string, string>): Promise<'opened' | 'missing'>;
  reveal(path: string): Promise<void>;
  settings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<Settings>;
  chooseLibrary(): Promise<Settings | null>;
  using(name: string): Promise<string[]>;
  renameValue(from: string, to: string): Promise<number>;
  allowRemote(allow: boolean): Promise<void>;
  menu(items: { id: string; label: string; danger?: boolean; separator?: boolean; disabled?: boolean }[]): Promise<string | null>;
  confirm(message: string, detail: string, action: string): Promise<boolean>;
  about(): Promise<{ version: string; licences: { name: string; version: string; licence: string }[] }>;
  link(url: string): Promise<void>;
}

export interface Bridge extends Api {
  platform: string;
  pathOf(file: File): string;
  on(event: 'changed' | 'command', fn: (arg: string) => void): void;
}

export const METHODS: (keyof Api)[] = [
  'tree', 'search', 'open', 'save', 'create', 'createFolder', 'rename', 'duplicate', 'move', 'trash', 'undoTrash', 'importDialog', 'importPaths',
  'exportItems', 'report', 'preview', 'openInOutlook', 'reveal', 'settings', 'saveSettings', 'chooseLibrary', 'using', 'renameValue', 'allowRemote', 'menu', 'confirm', 'about', 'link',
];
