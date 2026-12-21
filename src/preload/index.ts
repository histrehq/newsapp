import { contextBridge, ipcRenderer } from 'electron';

// The bridge between the page and the two other processes. The page gets functions, never
// the port or ipcRenderer themselves.

type Pending = { resolve: (value: unknown) => void; reject: (reason: Error) => void };

let port: MessagePort | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const queued: { id: number; method: string; args: unknown[] }[] = [];
const listeners = new Set<(event: unknown) => void>();

ipcRenderer.on('data-port', (event) => {
  port = event.ports[0];
  port.onmessage = ({ data }) => {
    if (data.event) {
      for (const listener of listeners) listener(data.event);
      return;
    }
    const waiting = pending.get(data.id);
    if (!waiting) return;
    pending.delete(data.id);
    if (data.error) waiting.reject(new Error(data.error));
    else waiting.resolve(data.result);
  };
  for (const message of queued.splice(0)) port.postMessage(message);
});
ipcRenderer.send('data-port:request');

contextBridge.exposeInMainWorld('newsapp', {
  call(method: string, ...args: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, { resolve, reject });
      const message = { id, method, args };
      if (port) port.postMessage(message);
      else queued.push(message);
    });
  },
  on(listener: (event: unknown) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  setKey: (value: string): Promise<boolean> => ipcRenderer.invoke('key:set', value),
  clearKey: (): Promise<boolean> => ipcRenderer.invoke('key:clear'),
  showPage: (url: string, rect: { x: number; y: number; width: number; height: number }, story: number | null): void =>
    ipcRenderer.send('page:show', url, rect, story),
  hidePage: (): void => ipcRenderer.send('page:hide'),
  closePage: (): void => ipcRenderer.send('page:close'),
  openExternal: (url: string): void => ipcRenderer.send('open-external', url),
  onActive(listener: (active: boolean) => void): void {
    ipcRenderer.on('window:active', (_event, active: boolean) => listener(active));
  },
  idleSeconds: (): Promise<number> => ipcRenderer.invoke('idle:seconds'),
  setZoom: (factor: number): void => ipcRenderer.send('zoom:set', factor),
  onTextSize(listener: (step: number) => void): void {
    ipcRenderer.on('text-size', (_event, step: number) => listener(step));
  },
});
