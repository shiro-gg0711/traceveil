// The only module (with collect.ts) that touches Playwright.
import { type Browser, chromium, type LaunchOptions } from 'playwright';
import { decodePng, histogram, type Img } from '../core/image.js';
import { type CollectedPage, CollectedPage as CollectedPageSchema, type Viewport } from '../core/schema.js';
import { COLLECT_SCRIPT } from './collect.js';

/** Full-page screenshots are clipped to this height (px) to bound memory and output size. */
export const MAX_CAPTURE_HEIGHT = 16000;
const FALLBACK_CHROMIUM = '/opt/pw-browsers/chromium';
/** Must equal the pinned `playwright` version in package.json (a unit test checks it). */
export const PLAYWRIGHT_VERSION = '1.63.0';
export const INSTALL_CHROMIUM = `npx -y playwright@${PLAYWRIGHT_VERSION} install chromium`;
const FREEZE_CSS =
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';

function launchOptions(): LaunchOptions {
  const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  return proxy ? { proxy: { server: proxy, bypass: '<-loopback>,localhost,127.0.0.1' } } : {};
}

export async function launch(): Promise<Browser> {
  try {
    return await chromium.launch(launchOptions());
  } catch (err) {
    if (!String(err).includes("Executable doesn't exist")) throw err;
    try {
      return await chromium.launch({ ...launchOptions(), executablePath: FALLBACK_CHROMIUM });
    } catch {
      throw new Error(
        `Chromium for Playwright ${PLAYWRIGHT_VERSION} is not installed. Run once on this machine: ${INSTALL_CHROMIUM}`,
      );
    }
  }
}

export interface Capture {
  page: CollectedPage;
  screenshot: Img; // full page (clipped to MAX_CAPTURE_HEIGHT), deviceScaleFactor 1
}

export async function capture(url: string, viewport: Viewport, browser?: Browser): Promise<Capture> {
  const own = browser ? null : await launch();
  const b = browser ?? (own as Browser);
  const context = await b.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 45_000 });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await page.addStyleTag({ content: FREEZE_CSS });
    // Trigger lazy content: scroll down in viewport steps, then back to the top.
    await page.evaluate(`(async () => {
      const step = window.innerHeight;
      for (let i = 0; i < 40 && window.scrollY + step < document.documentElement.scrollHeight; i++) {
        window.scrollBy(0, step);
        await new Promise((r) => setTimeout(r, 100));
      }
      window.scrollTo(0, 0);
    })()`);
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
    await page.evaluate('document.fonts.ready.then(() => true)');
    await page.waitForTimeout(200);

    const collected = (await page.evaluate(COLLECT_SCRIPT)) as Omit<
      CollectedPage,
      'url' | 'viewport' | 'pixels'
    >;
    const height = Math.min(Math.max(collected.pageHeight, viewport.height), MAX_CAPTURE_HEIGHT);
    const png = await page.screenshot({
      fullPage: true,
      clip: { x: 0, y: 0, width: viewport.width, height },
      animations: 'disabled',
      caret: 'hide',
    });
    const screenshot = decodePng(png);
    const result = CollectedPageSchema.parse({
      ...collected,
      url: page.url(),
      viewport,
      pixels: histogram(screenshot),
    });
    return { page: result, screenshot };
  } finally {
    await context.close();
    await own?.close();
  }
}
