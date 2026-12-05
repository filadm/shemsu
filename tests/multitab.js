// Two copies of the app open at once (two tabs, or the installed app plus a browser tab) share
// one saved ledger. A copy that has been open a while must never overwrite what the other saved.
// Usage: node tests/multitab.js http://localhost:8765/
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8765/';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('shemsu-data-v1') || '{"customers":[],"transactions":[]}'));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const errs = [];
  const open = async () => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    // Lets a test make this tab "deaf" to the other tab's saves, like a phone tab frozen in the
    // background: registered before the app, so it runs first and can stop the app's listeners.
    await p.addInitScript(() => {
      const stop = (e) => { if (window.__deaf) e.stopImmediatePropagation(); };
      window.addEventListener('storage', stop);
      document.addEventListener('visibilitychange', stop);
    });
    await p.goto(BASE);
    return p;
  };
  const credit = async (p, name, amt) => {
    await p.click('[data-action=add-credit]');
    await p.fill('#txnForm .item-row >> nth=0 >> [name=iitem]', name);
    await p.fill('#txnForm .item-row >> nth=0 >> [name=iprice]', String(amt));
    await p.click('#txnForm .btn-primary');
  };
  const pay = async (p, amt) => {
    await p.click('[data-action=add-payment]');
    await p.fill('#txnForm [name=amount]', String(amt));
    await p.click('#txnForm .btn-primary');
  };
  const amountOf = (p) => p.locator('.balance-card .amount').innerText();

  // Set up one customer, then open them in two tabs before either records anything.
  const A = await open();
  await A.click('[data-action=add-customer]');
  await A.fill('#customerForm [name=name]', 'ሙከራ');
  await A.click('#customerForm .btn-primary');
  const B = await open();
  await B.click('.customer');
  ok('both tabs show the customer', (await A.locator('.cust-name').innerText()) === 'ሙከራ' && (await B.locator('.cust-name').innerText()) === 'ሙከራ');

  // 1. The reported case: 100 in tab A, then 20 in tab B (opened earlier).
  //    Tab B is made deaf to A's save, like a phone tab frozen in the background, so this checks
  //    the save itself, not only the live refresh.
  const deaf = (p, on) => p.evaluate((on) => { window.__deaf = on; }, on);
  await deaf(B, true);
  await credit(A, 'ስኳር', 100);
  ok('stale tab B still shows the old balance', (await B.locator('.txn').count()) === 0);
  await credit(B, 'ዘይት', 20);
  await deaf(B, false);
  let d = await stored(A);
  ok('ዱቤ from both tabs kept (100 + 20)', d.transactions.length === 2 && d.transactions.reduce((s, t) => s + t.amount, 0) === 120, JSON.stringify(d.transactions.map((t) => t.amount)));
  await A.reload(); await A.click('.customer');
  ok('after reload balance is 120', /^120 ብር/.test(await amountOf(A)), await amountOf(A));
  ok('tab B shows both entries', (await B.locator('.txn').count()) === 2 && /^120 ብር/.test(await amountOf(B)), await amountOf(B));

  // 2. A form left open while the other tab saves still saves on top, not over it.
  await A.click('[data-action=add-payment]');
  await A.fill('#txnForm [name=amount]', '30');
  await credit(B, 'ሩዝ', 50);                  // B saves while A's form is open
  await A.click('#txnForm .btn-primary');
  d = await stored(B);
  ok('open form + other tab save: both kept', d.transactions.length === 4, String(d.transactions.length));
  ok('balance 120 + 50 − 30 = 140 in both tabs', /^140 ብር/.test(await amountOf(A)) && /^140 ብር/.test(await amountOf(B)), `${await amountOf(A)} / ${await amountOf(B)}`);

  // 3. Delete in one tab, add in the other: delete sticks, new entry kept.
  const victim = d.transactions.find((t) => t.amount === 20).id;
  await A.click(`[data-txn="${victim}"]`); await A.click('[data-confirm]');
  await pay(B, 10);
  d = await stored(A);
  ok('delete in A + payment in B: both applied', d.transactions.length === 4 && !d.transactions.some((t) => t.id === victim), JSON.stringify(d.transactions.map((t) => t.amount)));
  ok('balance 110 in both tabs', /^110 ብር/.test(await amountOf(A)) && /^110 ብር/.test(await amountOf(B)), `${await amountOf(A)} / ${await amountOf(B)}`);

  // 4. Undo of a delete in a stale tab does not drop the other tab's work.
  const v2 = d.transactions.find((t) => t.amount === 10).id;
  await A.click(`[data-txn="${v2}"]`); await A.click('[data-confirm]');
  await credit(B, 'ዳቦ', 5);
  await A.click('.toast .undo');
  d = await stored(A);
  ok('undo delete in A keeps B\'s new ዱቤ', d.transactions.length === 5 && d.transactions.some((t) => t.id === v2), JSON.stringify(d.transactions.map((t) => t.amount)));

  // 5. Rename in one tab while the other records ዱቤ.
  await A.click('[data-action=edit-customer]');
  await A.fill('#customerForm [name=name]', 'ሙከራ 2');
  await credit(B, 'ሻይ', 7);
  await A.click('#customerForm .btn-primary');
  d = await stored(B);
  ok('rename in A + ዱቤ in B: both kept', d.customers[0].name === 'ሙከራ 2' && d.transactions.length === 6, `${d.customers[0].name} ${d.transactions.length}`);
  ok('tab B shows the new name', (await B.locator('.cust-name').innerText()) === 'ሙከራ 2');

  // 6. Customer deleted in A while B has a ዱቤ form open: B's draft is not saved silently, B says so.
  await B.click('[data-action=add-credit]');
  await B.fill('#txnForm .item-row >> nth=0 >> [name=iitem]', 'ቡና');
  await B.fill('#txnForm .item-row >> nth=0 >> [name=iprice]', '40');
  await A.click('[data-action=delete-customer]'); await A.click('[data-confirm]');
  await B.click('#txnForm .btn-primary');
  d = await stored(A);
  ok('no orphan ዱቤ for a deleted customer', d.customers.length === 0 && d.transactions.length === 0, JSON.stringify(d));
  ok('tab B explains the customer was removed, form kept open', await B.locator('#txnForm [data-err]').isVisible() && /ተሰርዟል/.test(await B.locator('#txnForm [data-err]').innerText()));
  await B.click('[data-close]');

  // 7. Restore: the safety copy holds what is really saved, even from a stale tab,
  //    and a restore confirmed in a stale tab re-checks before replacing.
  await A.click('[data-action=add-customer]');
  await A.fill('#customerForm [name=name]', 'ቀደም');
  await A.click('#customerForm .btn-primary');
  await credit(A, 'ስኳር', 100);
  await A.goto(BASE);
  const backup = { customers: [{ id: 'x1', name: 'ከፋይል', phone: '', createdAt: '2026-01-01T00:00:00.000Z' }], transactions: [] };
  await A.setInputFiles('#importFile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await A.locator('[data-confirm-restore]').waitFor();
  await B.goto(BASE); await B.click('.customer'); await credit(B, 'ዘይት', 60); // saved after A's preview opened
  await A.click('[data-confirm-restore]');
  ok('restore in stale tab asks again after data changed', await A.locator('[data-confirm-restore]').isVisible() && /2/.test(await A.locator('.sheet').innerText()));
  await A.click('[data-confirm-restore]');
  d = await stored(A);
  const safety = await A.evaluate(() => JSON.parse(localStorage.getItem('shemsu-data-v1-before-restore')));
  ok('restore applied', d.customers.length === 1 && d.customers[0].name === 'ከፋይል');
  ok('safety copy has both entries (incl. the other tab\'s)', safety.transactions.length === 2, String(safety.transactions.length));
  ok('other tab switches to the restored data', (await B.locator('.customer .name').allInnerTexts()).join() === 'ከፋይል');

  ok('no page errors', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
