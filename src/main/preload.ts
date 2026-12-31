import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { METHODS } from '../shared/api';

const bridge: Record<string, unknown> = {
  platform: process.platform,
  pathOf: (file: File) => webUtils.getPathForFile(file),
  on: (event: string, fn: (arg: string) => void) => { if (event === 'changed' || event === 'command') ipcRenderer.on(event, (_e, arg: string) => fn(arg)); },
};
for (const m of METHODS) bridge[m] = (...args: unknown[]) => ipcRenderer.invoke('api', m, ...args);
contextBridge.exposeInMainWorld('api', bridge);
