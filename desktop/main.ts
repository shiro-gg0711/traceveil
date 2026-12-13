// Electron main process: runs the Hono API in-process on a free loopback port and shows the viewer.
// The desktop shell only adds what a browser tab cannot do (see preload.cjs for the bridge).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';

const appRoot = app.getAppPath(); // package root (dist/, examples/ are shipped inside it)
const dataDir = join(app.getPath('userData'), 'workspace'); // holds .dna/ (refs, runs, arenas)
const browsersDir = join(app.getPath('userData'), 'browsers'); // Chromium downloaded on demand

// Must be set before Playwright is loaded: it reads the browsers path at import time.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= browsersDir;
mkdirSync(dataDir, { recursive: true });
process.chdir(dataDir); // the API and reports address artifacts relative to cwd

const require = createRequire(import.meta.url);
let win: BrowserWindow | null = null;
let origin = '';

async function startServer(): Promise<string> {
  const { serve } = await import('@hono/node-server');
  const { createApp } = await import('../src/server/app.js');
  const fetch = createApp({
    webDir: join(appRoot, 'dist', 'web'),
    exampleContent: join(appRoot, 'examples', 'arena-content.json'),
  }).fetch;
  return new Promise((ok) => {
    serve({ fetch, hostname: '127.0.0.1', port: 0 }, (info) => ok(`http://127.0.0.1:${info.port}`));
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'Design DNA Studio',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: join(appRoot, 'desktop', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // Links to other sites open in the system browser; the window never leaves the local API.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${origin}/`)) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });
  void win.loadURL(`${origin}/`);
  win.on('closed', () => {
    win = null;
  });
}

/** Path inside the data dir, or null if `rel` escapes it. */
function insideData(rel: string): string | null {
  const abs = resolve(dataDir, rel);
  return abs === dataDir || abs.startsWith(dataDir + sep) ? abs : null;
}

function installChromium(): Promise<void> {
  const cli = join(dirname(require.resolve('playwright/package.json')), 'cli.js'); // cli.js is not exported
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, [cli, 'install', '--only-shell', 'chromium'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
    let last = ''; // last output line, surfaced in the error
    const forward = (chunk: Buffer) => {
      const line = chunk
        .toString()
        .split(/[\r\n]+/)
        .filter(Boolean)
        .pop()
        ?.trim();
      if (!line) return;
      last = line;
      win?.webContents.send('browser:progress', line);
    };
    child.stdout.on('data', forward);
    child.stderr.on('data', forward);
    child.on('error', fail);
    child.on('close', (code) =>
      code === 0 ? ok() : fail(new Error(`Chromium download failed (exit ${code}): ${last}`)),
    );
  });
}

function registerIpc() {
  const browser = () => import('../src/extract/browser.js');
  ipcMain.handle('browser:status', async () => (await browser()).detectBrowser());
  ipcMain.handle('browser:install', async () => {
    await installChromium();
    return (await browser()).detectBrowser();
  });
  ipcMain.handle('data:open', async (_e, rel: unknown) => {
    const abs = insideData(typeof rel === 'string' ? rel : '.');
    if (abs) await shell.openPath(abs);
  });
  ipcMain.handle('file:pickHtml', async () => {
    const r = await dialog.showOpenDialog(win as BrowserWindow, {
      title: 'Choose a page to critique',
      properties: ['openFile'],
      filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    });
    const file = r.filePaths[0];
    return r.canceled || !file ? null : pathToFileURL(file).href;
  });
  // Write tokens.css + .claude/rules/design.md for a ref into a folder the user picks (= `dna compile`).
  ipcMain.handle('ref:export', async (_e, name: unknown) => {
    const { isSafeName } = await import('../src/core/fs.js');
    if (typeof name !== 'string' || !isSafeName(name)) throw new Error('invalid ref name');
    const r = await dialog.showOpenDialog(win as BrowserWindow, {
      title: 'Export tokens.css and .claude/rules/design.md to…',
      properties: ['openDirectory', 'createDirectory'],
    });
    const outDir = r.filePaths[0];
    if (r.canceled || !outDir) return null;
    const { runCompile } = await import('../src/compile/index.js');
    await runCompile({ dnaPath: join(dataDir, '.dna', 'refs', name, 'design-dna.json'), outDir });
    shell.showItemInFolder(join(outDir, 'tokens.css'));
    return outDir;
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.whenReady().then(async () => {
    registerIpc();
    origin = await startServer();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => app.quit());
}
