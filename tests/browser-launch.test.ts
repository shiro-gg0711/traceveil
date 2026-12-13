import { describe, expect, it } from 'vitest';
import { isMissingBrowserError } from '../src/extract/browser.js';

describe('isMissingBrowserError', () => {
  it('matches the not-installed messages Playwright emits per candidate', () => {
    expect(
      isMissingBrowserError(
        new Error("browserType.launch: Executable doesn't exist at /x/chromium_headless_shell-1243/chrome"),
      ),
    ).toBe(true);
    expect(
      isMissingBrowserError(
        new Error("browserType.launch: Chromium distribution 'msedge' is not found at /opt/microsoft/msedge"),
      ),
    ).toBe(true);
    expect(
      isMissingBrowserError(
        new Error("browserType.launch: Failed to launch chromium because executable doesn't exist at /nope"),
      ),
    ).toBe(true);
  });

  it('does not swallow real launch failures', () => {
    expect(
      isMissingBrowserError(new Error('browserType.launch: Target page, context or browser has been closed')),
    ).toBe(false);
  });
});
