// Money must add up exactly: the total shown while typing, the total saved, the receipt,
// the balance, the "paid" label and the balance message all agree, to the santim.
// Usage: node tests/money.js http://localhost:8765/
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8765/';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('shemsu-data-v1')));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE);
  const addCust = async (name, phone = '0911000000') => {
    if (await p.locator('[data-action=back]').count()) await p.click('[data-action=back]');
    await p.click('[data-action=add-customer]');
    await p.fill('#customerForm [name=name]', name);
    await p.fill('#customerForm [name=phone]', phone);
    await p.click('#customerForm .btn-primary');
  };
  const credit = async (amt, qty = '1', item = 'እቃ') => {
    await p.click('[data-action=add-credit]');
    await p.fill('#txnForm .item-row >> nth=0 >> [name=iitem]', item);
    await p.fill('#txnForm .item-row >> nth=0 >> [name=iqty]', qty);
    await p.fill('#txnForm .item-row >> nth=0 >> [name=iprice]', String(amt));
    await p.click('#txnForm .btn-primary');
  };
  const pay = async (amt) => {
    await p.click('[data-action=add-payment]');
    await p.fill('#txnForm [name=amount]', String(amt));
    await p.click('#txnForm .btn-primary');
  };
  const balanceMsg = async () => {
    await p.click('[data-action=send-balance]');
    const m = await p.inputValue('.msg-preview');
    await p.click('[data-close]');
    return m;
  };

  // 1. Weighed item: 0.125 kg at 400 birr/kg is 50 birr everywhere.
  await addCust('ሚዛን');
  await p.click('[data-action=add-credit]');
  await p.fill('#txnForm .item-row >> nth=0 >> [name=iitem]', 'ቅቤ');
  await p.fill('#txnForm .item-row >> nth=0 >> [name=iqty]', '0.125');
  await p.fill('#txnForm .item-row >> nth=0 >> [name=iprice]', '400');
  const preview = await p.locator('[data-total]').innerText();
  ok('preview total 0.125 × 400 = 50', preview === '50 ብር', preview);
  await p.click('#txnForm [data-and-send]');
  const receipt = await p.inputValue('.msg-preview');
  await p.click('[data-close]');
  let d = await stored(p);
  let t = d.transactions[d.transactions.length - 1];
  ok('saved total is 50', t.amount === 50, String(t.amount));
  ok('saved quantity keeps 0.125', t.items[0].qty === 0.125, String(t.items[0].qty));
  ok('receipt line and total say 50', receipt.includes('• ቅቤ 0.125 × 400 = 50 ብር') && receipt.includes('ጠቅላላ፦ 50 ብር'), receipt);
  ok('history note shows 0.125', /ቅቤ 0\.125×400/.test(await p.locator('.txn').first().innerText()));
  ok('balance 50', /^50 ብር/.test(await p.locator('.balance-card .amount').innerText()));
  ok('balance message line says 50', (await balanceMsg()).includes('• ቅቤ 0.125 × 400 = 50 ብር'));
  // Several weighed lines: preview = saved = sum of the receipt lines.
  await p.click('[data-action=add-credit]');
  await p.fill('.item-row >> nth=0 >> [name=iitem]', 'ሀ'); await p.fill('.item-row >> nth=0 >> [name=iqty]', '0.333'); await p.fill('.item-row >> nth=0 >> [name=iprice]', '10.25');
  await p.click('.add-row');
  await p.fill('.item-row >> nth=1 >> [name=iitem]', 'ለ'); await p.fill('.item-row >> nth=1 >> [name=iqty]', '1.005'); await p.fill('.item-row >> nth=1 >> [name=iprice]', '3');
  const prev2 = await p.locator('[data-total]').innerText();
  await p.click('#txnForm [data-and-send]');
  const r2 = await p.inputValue('.msg-preview'); await p.click('[data-close]');
  d = await stored(p); t = d.transactions[d.transactions.length - 1];
  const lineSum = [...r2.matchAll(/^• .* = ([\d.,]+) ብር$/gm)].reduce((s, m) => s + Math.round(parseFloat(m[1].replace(/,/g, '')) * 100), 0) / 100;
  ok('rounding: 0.333 × 10.25 = 3.41 and 1.005 × 3 = 3.02 (half-up, no float slip)', r2.includes('= 3.41 ብር') && r2.includes('= 3.02 ብር') && t.amount === 6.43, r2);
  ok('multi-line: preview = saved = receipt total = sum of lines', prev2 === `${t.amount} ብር` && r2.includes(`ጠቅላላ፦ ${t.amount} ብር`) && lineSum === t.amount, `${prev2} / ${t.amount} / ${lineSum}`);

  // 2. Balance message explains credit carried forward from an overpayment.
  await addCust('ትርፍ');
  await credit(100); await pay(130); await credit(100);
  ok('balance 70', /^70 ብር/.test(await p.locator('.balance-card .amount').innerText()));
  let m = await balanceMsg();
  ok('balance message shows the 30 birr carried-forward credit', /ቀደም.*30 ብር/.test(m) && m.includes('ቀሪ ዱቤ፦ 70 ብር'), m);
  await pay(20);
  m = await balanceMsg();
  ok('carried credit and later payment both shown (100 − 30 − 20 = 50)', /ቀደም.*30 ብር/.test(m) && m.includes('የተከፈለ፦ 20 ብር') && m.includes('ቀሪ ዱቤ፦ 50 ብር'), m);

  // 3. Decimal payoff: 50.10 + 50.20 − 100.30 is fully paid everywhere.
  await addCust('ሳንቲም');
  await credit('50.10'); await credit('50.20');
  await p.click('[data-action=add-payment]'); await p.click('#txnForm [data-set]');
  ok('pay-all chip offers 100.3', (await p.inputValue('#txnForm [name=amount]')) === '100.3');
  await p.fill('#txnForm [name=amount]', '100.30');
  await p.click('#txnForm [data-and-send]');
  const pm = await p.inputValue('.msg-preview'); await p.click('[data-close]');
  ok('customer page: ዱቤ የለም', (await p.locator('.balance-card .label').first().innerText()) === 'ዱቤ የለም' && await p.locator('.balance-card .amount.clear').count() === 1);
  ok('no "overpaid" note', !(await p.locator('text=ትርፍ ክፍያ አለ').count()));
  ok('payment receipt says fully paid', pm.includes('ዱቤዎ ሙሉ በሙሉ ተከፍሏል'), pm);
  ok('balance message says nothing owed', (await balanceMsg()).includes('ምንም ያልተከፈለ ዱቤ የለብዎትም'));
  await p.click('[data-action=back]');
  ok('home list shows ✓ paid', (await p.locator('.customer', { hasText: 'ሳንቲም' }).locator('.balance').innerText()).includes('✓'));
  const sum = await p.locator('.summary .value').allInnerTexts();
  ok('home summary: 56.43 + 50 = 106.43 owed, 2 debtors (the paid-up one not counted)', /^106\.43 ብር/.test(sum[0]) && sum[1] === '2', JSON.stringify(sum));

  // 4. Old backups (birr amounts as plain numbers, qty rounded to 2 places) still load and add up.
  const old = {
    customers: [{ id: 'o1', name: 'ድሮ', phone: '0911', createdAt: '2026-11-01T00:00:00.000Z' }],
    transactions: [
      { id: 't1', customerId: 'o1', type: 'credit', amount: 0.1, note: '', date: '2026-11-01T01:00:00.000Z' },
      { id: 't2', customerId: 'o1', type: 'credit', amount: 0.2, note: '', date: '2026-11-01T02:00:00.000Z' },
      { id: 't3', customerId: 'o1', type: 'payment', amount: 0.3, note: '', date: '2026-11-01T03:00:00.000Z' },
      { id: 't4', customerId: 'o1', type: 'credit', amount: 52, note: 'ቅቤ 0.13×400', items: [{ name: 'ቅቤ', qty: 0.13, price: 400 }], date: '2026-11-02T01:00:00.000Z' },
    ],
    items: { 'ቅቤ': { price: 400, used: '2026-11-02T01:00:00.000Z' } },
  };
  await p.setInputFiles('#importFile', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) });
  await p.click('[data-confirm-restore]');
  ok('old backup restores unchanged', JSON.stringify(await stored(p)) === JSON.stringify(old));
  ok('old backup: 0.1 + 0.2 − 0.3 counts as paid; balance 52 (saved amounts kept as recorded)', /^52 ብር/.test(await p.locator('.summary .value').first().innerText()));
  await p.click('.customer');
  ok('old backup balance message keeps recorded line', (await balanceMsg()).includes('ቀሪ ዱቤ፦ 52 ብር'));

  ok('no page errors', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
