// Sandboxed preload: exposes a narrow bridge as window.desktop (types: web/src/desktop.ts).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  browserStatus: () => ipcRenderer.invoke('browser:status'),
  installBrowser: () => ipcRenderer.invoke('browser:install'),
  onBrowserProgress: (fn) => {
    const listener = (_e, line) => fn(String(line));
    ipcRenderer.on('browser:progress', listener);
    return () => ipcRenderer.removeListener('browser:progress', listener);
  },
  openData: (rel) => ipcRenderer.invoke('data:open', rel),
  pickHtml: () => ipcRenderer.invoke('file:pickHtml'),
  exportRef: (name) => ipcRenderer.invoke('ref:export', name),
});
