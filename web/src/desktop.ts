// Bridge exposed by desktop/preload.cjs when the viewer runs inside the desktop app; absent in a browser.
export type BrowserSource = 'playwright' | 'chrome' | 'msedge' | 'fallback';

export interface DesktopBridge {
  /** Browser used for extract/critique, or null when none is installed. */
  browserStatus(): Promise<BrowserSource | null>;
  /** Downloads Playwright's headless Chromium (~100 MB) into the app data folder. */
  installBrowser(): Promise<BrowserSource | null>;
  onBrowserProgress(fn: (line: string) => void): () => void;
  /** Opens a folder under the data dir (e.g. ".dna/refs/example") in the OS file manager. */
  openData(rel?: string): Promise<void>;
  /** Native file picker for an .html file; resolves to its file:// URL. */
  pickHtml(): Promise<string | null>;
  /** Writes tokens.css + .claude/rules/design.md into a chosen folder; resolves to it. */
  exportRef(name: string): Promise<string | null>;
}

declare global {
  interface Window {
    desktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window === 'undefined' ? undefined : window.desktop;

export const BROWSER_LABEL: Record<BrowserSource, string> = {
  playwright: 'Chromium (downloaded)',
  chrome: 'Google Chrome',
  msedge: 'Microsoft Edge',
  fallback: 'Chromium (system)',
};
