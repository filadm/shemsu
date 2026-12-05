// Saves survive Chrome being killed while the app is open (Android keeps recent localStorage writes in
// memory until the app goes to the background). Simulated here by putting an older saved ledger back
// into localStorage, the way it looks after such a kill. Usage: node tests/durable.js URL
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8765/';
const KEY = 'shemsu-data-v1';
let fails = 0;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'] });
  const p = await ctx.newPage();
  await p.goto(BASE); await p.evaluate(() => navigator.serviceWorker.ready);
  const raw = () => p.evaluate((k) => localStorage.getItem(k), KEY);
  const safeWritten = () => p.waitForFunction((k) => new Promise((res) => { const o = indexedDB.open('shemsu-safe-v1');
    o.onsuccess = () => { const g = o.result.transaction('kv').objectStore('kv').get('ledger'); g.onsuccess = () => { o.result.close(); res(g.result && g.result.raw === localStorage.getItem(k)); }; };
    o.onerror = () => res(false); }), KEY);
  const addCust = async (name) => { await p.click('[data-action=add-customer]'); await p.fill('#customerForm [name=name]', name); await p.click('#customerForm .btn-primary'); await p.click('[data-action=back]'); };
  const names = () => p.locator('.customer .name').allInnerTexts();

  await addCust('አንድ'); const one = await raw();
  await addCust('ሁለት'); await addCust('ሶስት'); await safeWritten();
  // Chrome killed: the last two saves never reached the phone's storage.
  await p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, one]);
  await p.reload(); await p.waitForTimeout(500);
  ok('lost saves are put back on the next open', JSON.stringify((await names()).sort()) === JSON.stringify(['ሁለት', 'ሶስት', 'አንድ'].sort()), JSON.stringify(await names()));

  // Killed before the very first save reached storage: nothing in localStorage at all.
  await p.evaluate((k) => localStorage.removeItem(k), KEY);
  await p.reload(); await p.waitForTimeout(500);
  ok('lost first saves are put back too', (await names()).length === 3, JSON.stringify(await names()));

  // A ledger the copy never wrote (e.g. saved by an older app version after a rollback) is left alone.
  const foreign = JSON.stringify({ customers: [{ id: 'x', name: 'ሌላ', phone: '', createdAt: new Date().toISOString() }], transactions: [] });
  await p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, foreign]);
  await p.reload(); await p.waitForTimeout(500);
  ok('a ledger saved elsewhere is never replaced', JSON.stringify(await names()) === '["ሌላ"]', JSON.stringify(await names()));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'durable saves OK');
  process.exit(fails ? 1 : 0);
})();
