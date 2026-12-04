// Upgrade test: a phone running the version that is live now gets the new release.
// Its saved shop data must survive, the new version must take over, and it must still work offline.
// Usage: node tests/upgrade.js OLD_SITE_DIR NEW_SITE_DIR
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const serve = require('./serve');
const [OLD, NEW] = process.argv.slice(2).map((d) => path.resolve(d));
const PORT = 8790, BASE = `http://localhost:${PORT}/`;
const cacheName = (dir) => (fs.readFileSync(path.join(dir, 'sw.js'), 'utf8').match(/const CACHE = '([^']+)'/) || [])[1];
let fails = 0;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
(async () => {
  const oldCache = cacheName(OLD), newCache = cacheName(NEW);
  ok('new release has a different cache name', oldCache && newCache && oldCache !== newCache, `${oldCache} -> ${newCache}`);
  const srv = await serve(OLD, PORT);
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'] });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE); await p.evaluate(() => navigator.serviceWorker.ready);
  // The shop's data, written the way every version so far stores it.
  const data = { customers: [{ id: 'c1', name: 'አበበ', phone: '0911223344', createdAt: new Date().toISOString() }],
    transactions: [{ id: 't1', customerId: 'c1', type: 'credit', amount: 345, note: 'ስኳር', date: new Date().toISOString(),
      items: [{ name: 'ስኳር', qty: 3, price: 115 }] }], items: { 'ስኳር': 115 } };
  const meta = { shopName: 'የሙከራ ሱቅ', lastBackup: new Date().toISOString() };
  await p.evaluate(([d, m]) => { localStorage.setItem('shemsu-data-v1', JSON.stringify(d)); localStorage.setItem('shemsu-meta-v1', JSON.stringify(m)); }, [data, meta]);
  await p.reload();
  ok('old version shows the customer', await p.locator('.customer', { hasText: 'አበበ' }).isVisible());
  // Deploy: the server now serves the new release. The phone opens the app twice (update, then use).
  srv.root = NEW;
  await p.reload();
  // The new service worker installs in the background and clears the old cache when it activates.
  for (let t = 0; t < 40; t++) {
    const k = await p.evaluate(() => caches.keys());
    if (process.env.DEBUG) console.log('  caches:', JSON.stringify(k));
    if (k.includes(newCache) && !k.includes(oldCache)) break;
    await p.waitForTimeout(500);
  }
  await p.reload();
  const keys = await p.evaluate(() => caches.keys());
  ok('new version took over, old cache removed', keys.includes(newCache) && !keys.includes(oldCache), JSON.stringify(keys));
  const want = (fs.readFileSync(path.join(NEW, 'index.html'), 'utf8').match(/name="app-version" content="([^"]+)"/) || [])[1];
  const got = await p.evaluate(() => (document.querySelector('meta[name=app-version]') || {}).content);
  ok('page shown is the new release', want && got === want, `${got}`);
  const after = await p.evaluate(() => [localStorage.getItem('shemsu-data-v1'), localStorage.getItem('shemsu-meta-v1')]);
  ok('shop data unchanged after update', JSON.stringify(JSON.parse(after[0]).customers) === JSON.stringify(data.customers)
    && JSON.stringify(JSON.parse(after[0]).transactions) === JSON.stringify(data.transactions));
  ok('shop name kept after update', JSON.parse(after[1]).shopName === meta.shopName);
  ok('new version shows the customer and balance', await p.locator('.customer', { hasText: 'አበበ' }).isVisible()
    && /345/.test(await p.locator('.customer', { hasText: 'አበበ' }).innerText()));
  await ctx.setOffline(true); await p.reload();
  ok('new version works offline', await p.locator('.customer', { hasText: 'አበበ' }).isVisible());
  await ctx.setOffline(false);
  ok('no JS errors', errs.length === 0, JSON.stringify(errs));
  await b.close(); srv.server.close();
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
