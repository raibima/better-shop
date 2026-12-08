// End-to-end test: loads the unpacked extension in Chromium, serves a fake Shopee
// search page, and checks that the extension dims the not-relevant results.
// Needs: Playwright, and the backend running with JUDGE_PROVIDER=keyword on port 3000:
//   (cd ../backend && JUDGE_PROVIDER=keyword npm run dev) &
//   node test/e2e.cjs
const { chromium } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

(async () => {
  const extDir = path.resolve(__dirname, '..');
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bettershop-'));
  const context = await chromium.launchPersistentContext(userDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  const fixture = fs.readFileSync(path.join(__dirname, 'fixture-search.html'), 'utf8');
  await context.route('https://shopee.co.id/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: fixture }),
  );

  // Point the extension at the local backend.
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  // Wait for onInstalled to write the defaults first, so it does not overwrite our value.
  await worker.evaluate(async () => {
    for (let i = 0; i < 50 && !(await chrome.storage.sync.get('backendUrl')).backendUrl; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    await chrome.storage.sync.set({ backendUrl: 'http://localhost:3000' });
  });

  const page = await context.newPage();
  page.on('console', (m) => m.text().includes('BetterShop') && console.log('page:', m.text()));
  await page.goto('https://shopee.co.id/search?keyword=laptop');

  // Wait until all 4 cards (3 at load, 1 added later) have a verdict.
  await page.waitForFunction(() => document.querySelectorAll('[data-bettershop]').length === 4, null, { timeout: 15000 });
  const state = await page.$$eval('li', (lis) =>
    lis.map((li) => ({ text: li.innerText.split('\n')[0], verdict: li.dataset.bettershop, dimmed: li.classList.contains('bettershop-dim') })),
  );
  const badge = await page.textContent('#bettershop-badge span');
  console.log(JSON.stringify({ state, badge }, null, 2));

  const expected = ['relevant', 'irrelevant', 'relevant', 'irrelevant'];
  let ok =
    JSON.stringify(state.map((s) => s.verdict)) === JSON.stringify(expected) &&
    state.filter((s) => s.dimmed).length === 2 &&
    badge.includes('2 of 4');

  // "Show all" removes the dim.
  await page.click('#bettershop-badge button');
  const dimmedAfter = await page.$$eval('.bettershop-dim', (els) => els.length);
  ok = ok && dimmedAfter === 0;
  await page.screenshot({ path: path.join(os.tmpdir(), 'bettershop-e2e.png') });

  await context.close();
  console.log(ok ? 'E2E PASS' : 'E2E FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
