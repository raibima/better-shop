// End-to-end test: loads the unpacked extension in Chromium, serves a fake Shopee
// search page, and checks that the extension dims the not-relevant results.
// It starts the backend (offline keyword judge) on port 3000 by itself.
// Needs: Playwright, and `npm install` in ../backend.
//   node test/e2e.cjs
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function startBackend() {
  const proc = spawn('npm', ['run', 'dev'], {
    cwd: path.resolve(__dirname, '../../backend'),
    env: { ...process.env, JUDGE_PROVIDER: 'keyword', PORT: '3000' },
    detached: true,
    stdio: 'ignore',
  });
  return proc;
}

function stopBackend(proc) {
  try {
    process.kill(-proc.pid); // The whole process group (npm and the server).
  } catch {}
}

async function waitForBackend(up) {
  for (let i = 0; i < 50; i++) {
    const ok = await fetch('http://localhost:3000/api/health').then((r) => r.ok, () => false);
    if (ok === up) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Backend did not ${up ? 'start' : 'stop'}`);
}

let backend;
(async () => {
  backend = startBackend();
  await waitForBackend(true);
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
    lis.map((li) => ({ text: li.innerText.split('\n')[0], verdict: li.dataset.bettershop, dimmed: li.dataset.bettershopAction === 'dim' })),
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
  const dimmedAfter = await page.$$eval('[data-bettershop-action="dim"]', (els) => els.length);
  ok = ok && dimmedAfter === 0;
  await page.click('#bettershop-badge button'); // Filter again.

  // Shopee (React) can write className again. The dim must stay.
  await page.$$eval('li', (lis) => lis.forEach((li) => (li.className = 'shopee-search-item-result__item')));
  await page.waitForTimeout(300);
  const dimmedAfterRerender = await page.$$eval('[data-bettershop-action="dim"]', (els) =>
    els.filter((el) => getComputedStyle(el).opacity === '0.25').length,
  );
  ok = ok && dimmedAfterRerender === 2;

  // Go to result page 2 in the same tab (single-page app). The badge must count only page 2 cards.
  await page.evaluate(() => {
    history.pushState({}, '', '/search?keyword=laptop&page=1');
    document.getElementById('results').innerHTML =
      '<li class="shopee-search-item-result__item"><a href="/Laptop-HP-14-i.555.5005"><div>Laptop HP 14 inch</div><div>Rp5.000.000</div></a></li>' +
      '<li class="shopee-search-item-result__item"><a href="/Botol-Minum-i.666.6006"><div>Botol Minum 1 Liter</div><div>Rp20.000</div></a></li>';
  });
  await page.waitForFunction(() => document.querySelectorAll('[data-bettershop]').length === 2, null, { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('#bettershop-badge span').textContent.includes('checking'), null, { timeout: 15000 });
  const badge2 = await page.textContent('#bettershop-badge span');
  const dimmedPage2 = await page.$$eval('[data-bettershop-action="dim"]', (els) => els.length);
  console.log({ dimmedAfterRerender, badge2, dimmedPage2 });
  ok = ok && badge2 === 'BetterShop: 1 of 2 not relevant' && dimmedPage2 === 1;

  // Cache: stop the backend and load the first page again. The verdicts must come from the cache.
  stopBackend(backend);
  await waitForBackend(false);
  await page.goto('https://shopee.co.id/search?keyword=Laptop');
  await page.waitForFunction(() => document.querySelectorAll('[data-bettershop]').length === 4, null, { timeout: 15000 });
  const dimmedFromCache = await page.$$eval('[data-bettershop-action="dim"]', (els) => els.length);
  console.log({ dimmedFromCache });
  ok = ok && dimmedFromCache === 2;

  await page.screenshot({ path: path.join(os.tmpdir(), 'bettershop-e2e.png') });

  await context.close();
  stopBackend(backend);
  console.log(ok ? 'E2E PASS' : 'E2E FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  if (backend) stopBackend(backend);
  console.error(e);
  process.exit(1);
});
