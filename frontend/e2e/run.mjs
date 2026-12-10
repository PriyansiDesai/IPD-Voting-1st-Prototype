// End-to-end smoke tests for the QuantumVote prototype.
//
//   npm run test:e2e
//
// Starts its own Vite dev server, drives the app in your installed Google Chrome
// (or the browser at CHROME_PATH), and exits non-zero if any step fails.
// Screenshots of failures are written to e2e/output/.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { voterJourney } from './voter.mjs';
import { adminJourney } from './admin.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'e2e', 'output');
mkdirSync(out, { recursive: true });

const server = await createServer({ root, logLevel: 'error', server: { port: 5199 } });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');

let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
} catch (e) {
  console.error('Could not start Chrome. Install Google Chrome or set CHROME_PATH to a Chromium-based browser.\n', e.message);
  await server.close();
  process.exit(2);
}

let failures = 0;
for (const [name, journey] of [
  ['Voter journey', voterJourney],
  ['Admin journey', adminJourney],
]) {
  console.log(`\n${name}`);
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  const browserErrors = [];
  page.on('pageerror', (e) => browserErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && browserErrors.push(m.text()));

  const step = async (label, fn) => {
    try {
      await fn();
      console.log(`  ✓ ${label}`);
    } catch (e) {
      failures++;
      const file = join(out, `${name.replace(/\s+/g, '-')}-${label.replace(/[^a-z0-9]+/gi, '-')}.png`.toLowerCase());
      await page.screenshot({ path: file, fullPage: true }).catch(() => {});
      console.log(`  ✗ ${label}\n      ${String(e.message).split('\n')[0]}\n      screenshot: ${file}`);
      throw e;
    }
  };

  try {
    await page.goto(`${base}/login`);
    await page.evaluate(() => localStorage.clear());
    await journey({ page, base, step });
    await step('no browser errors', async () => {
      if (browserErrors.length) throw new Error(browserErrors.join(' | '));
    });
  } catch {
    // Stop this journey at the first failing step; continue with the next journey.
  }
  await context.close();
}

await browser.close();
await server.close();
console.log(failures ? `\n${failures} step(s) failed.` : '\nAll steps passed.');
process.exit(failures ? 1 : 0);
