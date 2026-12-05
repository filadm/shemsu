const { chromium, devices } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:8765/';
const out = process.argv[3] || require('os').tmpdir();
let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'], acceptDownloads: true, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type()==='error') errs.push(m.text()) });
  await p.goto(BASE); await p.evaluate(() => navigator.serviceWorker.ready);
  ok('home loads, empty state', await p.locator('.empty').isVisible());
  ok('app name is የሰፈር ሱቅ + logo', (await p.locator('h1').innerText()).startsWith('የሰፈር ሱቅ') && await p.locator('header .logo').isVisible());
  ok('Ethiopian date in header', /ዓ\.ም/.test(await p.locator('h1 .sub').innerText()), await p.locator('h1 .sub').innerText());
  const addCust = async (name, phone) => {
    await p.click('[data-action=add-customer]');
    await p.fill('#customerForm [name=name]', name);
    if (phone) await p.fill('#customerForm [name=phone]', phone);
    await p.click('#customerForm .btn-primary');
  };
  const txn = async (type, amt, note) => {
    await p.click(`[data-action=add-${type}]`);
    if (type === 'credit') {
      await p.fill('#txnForm .item-row >> nth=0 >> [name=iitem]', note || 'እቃ');
      await p.fill('#txnForm .item-row >> nth=0 >> [name=iqty]', '1');
      await p.fill('#txnForm .item-row >> nth=0 >> [name=iprice]', String(amt));
    } else {
      await p.fill('#txnForm [name=amount]', String(amt));
      if (note) await p.fill('#txnForm [name=note]', note);
    }
    await p.click('#txnForm .btn-primary');
  };
  // empty name rejected
  await p.click('[data-action=add-customer]'); await p.click('#customerForm .btn-primary');
  ok('blank customer name is refused', await p.locator('#customerForm').isVisible());
  await p.click('[data-close]');
  await addCust('አበበ ከበደ', '0911223344');
  ok('new customer opens detail view, big name shown', (await p.locator('.cust-name').innerText()) === 'አበበ ከበደ');
  await txn('credit', 250, '2 ኪሎ ስኳር');
  await txn('credit', 120.5, 'ዘይት');
  ok('balance after 2 ዱቤ = 370.5', /370\.5 ብር/.test(await p.locator('.balance-card .amount').innerText()), await p.locator('.balance-card .amount').innerText());
  await txn('payment', 100, 'ጥሬ');
  ok('balance after payment = 270.5', /270\.5 ብር/.test(await p.locator('.balance-card .amount').innerText()));
  ok('history shows 3 entries, notes visible', (await p.locator('.txn').count()) === 3 && await p.locator('text=2 ኪሎ ስኳር').isVisible());
  // zero / negative amount refused
  await p.click('[data-action=add-payment]'); await p.fill('#txnForm [name=amount]', '0'); await p.click('#txnForm .btn-primary');
  ok('zero amount refused', await p.locator('#txnForm').isVisible()); await p.click('[data-close]');
  ok('tel: link present', (await p.locator('a[href^="tel:"]').getAttribute('href')) === 'tel:0911223344');
  await p.click('[data-action=back]');
  await addCust('ሙሉ', '');
  await txn('credit', 50); await txn('payment', 50);
  await p.click('[data-action=back]');
  await addCust('Sara', '0922000000'); await txn('credit', 1000); await txn('payment', 1200);
  ok('overpayment shown as credit note', await p.locator('text=ትርፍ ክፍያ አለ').isVisible());
  await p.click('[data-action=back]');
  const summary = await p.locator('.summary .value').allInnerTexts();
  ok('home total outstanding = 270.5, 1 debtor', /270\.5/.test(summary[0]) && summary[1]==='1', JSON.stringify(summary));
  const names = await p.locator('.customer .name').allInnerTexts();
  ok('list sorted biggest debt first', names[0]==='አበበ ከበደ', JSON.stringify(names));
  ok('paid-up customer shows ✓', (await p.locator('.customer', {hasText:'ሙሉ'}).locator('.balance').innerText()).includes('✓'));
  await p.fill('#search', 'አበ'); ok('search by Amharic name', (await p.locator('.customer').count())===1);
  await p.fill('#search', '0922'); ok('search by phone', (await p.locator('.customer .name').allInnerTexts()).join()==='Sara');
  await p.fill('#search', 'sa'); ok('search is case-insensitive', (await p.locator('.customer').count())===1);
  await p.fill('#search', 'zzz'); ok('no-match message', await p.locator('.empty').isVisible());
  await p.fill('#search', '');
  // edit
  await p.click('.customer >> nth=0'); await p.click('[data-action=edit-customer]');
  await p.fill('#customerForm [name=name]', 'አበበ ከ.'); await p.click('#customerForm .btn-primary');
  ok('edit customer name', (await p.locator('.cust-name').innerText())==='አበበ ከ.'); await p.click('[data-action=back]');
  ok('install tip shown in browser tab', await p.locator('.notice', {hasText:'እንደ አፕ'}).isVisible());
  ok('backup reminder shown after 3+ entries', await p.locator('[data-notice=backup]').isVisible());
  // ---- simpler-flow features ----
  await p.click('[data-action=add-customer]');
  ok('no quick-amount buttons in forms', (await p.locator('[data-add]').count())===0);
  await p.fill('#customerForm [name=name]', 'ፈጣን'); await p.fill('#customerForm [name=phone]', '0911000000');
  await p.click('#customerForm [data-then-credit]');
  ok('"add & record ዱቤ" opens itemized form', await p.locator('#txnForm .item-row').isVisible() && /ፈጣን/.test(await p.locator('.sheet h2').innerText()));
  // itemized: empty list refused
  await p.click('#txnForm .btn-primary');
  ok('ዱቤ with no items is refused', await p.locator('#txnForm').isVisible() && /ቢያንስ/.test(await p.locator('[data-err]').innerText()));
  // item without price refused
  await p.click('[data-pick="ስኳር"]');
  await p.click('#txnForm .btn-primary');
  ok('item without price is refused', await p.locator('#txnForm').isVisible() && await p.locator('[name=iprice].bad').count() === 1);
  await p.fill('.item-row >> nth=0 >> [name=iqty]', '2'); await p.fill('.item-row >> nth=0 >> [name=iprice]', '25');
  await p.click('.add-row'); await p.fill('.item-row >> nth=1 >> [name=iitem]', 'ሻማ'); await p.fill('.item-row >> nth=1 >> [name=iqty]', '0.5'); await p.fill('.item-row >> nth=1 >> [name=iprice]', '40');
  ok('total is calculated from the list (2×25 + 0.5×40 = 70)', /^70 ብር$/.test(await p.locator('[data-total]').innerText()), await p.locator('[data-total]').innerText());
  await p.click('#txnForm .btn-primary');
  ok('itemized ዱቤ saved with total 70', /70 ብር/.test(await p.locator('.balance-card .amount').innerText()));
  ok('history shows the items', /ስኳር 2×25/.test(await p.locator('.txn').first().innerText()) && /ሻማ 0\.5×40/.test(await p.locator('.txn').first().innerText()));
  // remembered price + custom item appears as a pick
  await p.click('[data-action=add-credit]');
  ok('new item "ሻማ" is now a quick pick', await p.locator('[data-pick="ሻማ"]').count() === 1);
  await p.click('[data-pick="ስኳር"]');
  ok('last price remembered for ስኳር', (await p.inputValue('.item-row >> nth=0 >> [name=iprice]')) === '25');
  await p.click('[data-pick="ስኳር"]');
  ok('tapping the same pick again adds quantity', (await p.inputValue('.item-row >> nth=0 >> [name=iqty]')) === '2');
  await p.click('[data-close]');
  // save & send
  await p.click('[data-action=add-credit]');
  await p.click('[data-pick="ሻማ"]');
  await p.click('#txnForm [data-and-send]');
  ok('"save & send" opens the send sheet', await p.locator('.msg-preview').isVisible());
  const msg = await p.inputValue('.msg-preview');
  ok('receipt lists items, total and new balance', /• ሻማ 1 × 40 = 40 ብር\n/.test(msg) && /ጠቅላላ፦ 40 ብር/.test(msg) && /ቀሪ ዱቤ፦ 110 ብር/.test(msg), msg);
  await p.fill('[name=shop]', 'የሙከራ ሱቅ');
  const sms = await p.getAttribute('[data-send=sms]', 'href'), tg = await p.getAttribute('[data-send=tg]', 'href');
  ok('SMS link has number + message (with shop name)', sms.startsWith('sms:0911000000?body=') && decodeURIComponent(sms.split('body=')[1]).startsWith('ፈጣን፣') && decodeURIComponent(sms.split('body=')[1]).endsWith('እናመሰግናለን! — የሙከራ ሱቅ'), sms.slice(0,40));
  ok('Telegram share link has the message', tg.startsWith('https://t.me/share/url?url=') && decodeURIComponent(tg.split('url=')[1]).includes("• ሻማ 1 × 40 = 40 ብር"));
  await p.evaluate(() => document.querySelector('[data-send=sms]').removeAttribute('href'));
  await p.click('[data-send=sms]'); await p.waitForTimeout(400);
  ok('shop name saved after sending', await p.evaluate(() => JSON.parse(localStorage.getItem('shemsu-meta-v1')).shopName) === 'የሙከራ ሱቅ');
  ok('ዱቤ was saved before sending', /110 ብር/.test(await p.locator('.balance-card .amount').innerText()));
  await p.click('[data-action=send-balance]');
  const bm = await p.inputValue('.msg-preview');
  ok('send-balance message lists unpaid items', /^ፈጣን፣ ያልተከፈለ ዱቤዎ፦\n/.test(bm) && bm.includes('• ስኳር 2 × 25 = 50 ብር') && bm.includes('• ሻማ 0.5 × 40 = 20 ብር') && bm.includes('• ሻማ 1 × 40 = 40 ብር') && /ቀሪ ዱቤ፦ 110 ብር። እናመሰግናለን! — የሙከራ ሱቅ$/.test(bm), bm);
  ok('item field has no suggestion dropdown / autofill', await p.evaluate(() => !document.querySelector('datalist')) );
  await p.click('[data-close]');
  await p.click('.txn >> nth=0'); await p.click('[data-confirm]');
  await p.click('[data-action=add-credit]'); ok('no quick-amount buttons on ዱቤ form', (await p.locator('.chip').count())===0); await p.fill('.item-row >> nth=0 >> [name=iitem]', 'ሩዝ'); await p.fill('.item-row >> nth=0 >> [name=iprice]', '110'); await p.click('#txnForm .btn-primary');
  ok('record second ዱቤ', /180 ብር/.test(await p.locator('.balance-card .amount').innerText()));
  await p.click('.toast .undo');
  ok('undo last entry from toast', /70 ብር/.test(await p.locator('.balance-card .amount').innerText()));
  await p.click('[data-action=add-payment]'); await p.click('#txnForm [data-set]');
  ok('pay-all chip fills full balance', (await p.inputValue('#txnForm [name=amount]'))==='70');
  await p.click('#txnForm .btn-primary');
  ok('balance cleared after pay-all', (await p.locator('.balance-card .label').first().innerText())==='ዱቤ የለም');
  await p.click('[data-txn] >> nth=0'); await p.click('[data-confirm]');
  ok('tap entry to delete it', /70 ብር/.test(await p.locator('.balance-card .amount').innerText()) && (await p.locator('.txn').count())===1);
  await p.click('[data-action=delete-customer]'); await p.click('[data-confirm]');
  // ---- swipe gestures (mouse drag = pointer events) ----
  const drag = async (sel, dx, dy=0) => { const bb = await p.locator(sel).first().boundingBox(); const x=bb.x+bb.width/2, y=bb.y+bb.height/2; await p.mouse.move(x,y); await p.mouse.down(); for (let i=1;i<=8;i++) await p.mouse.move(x+dx*i/8, y+dy*i/8); await p.mouse.up(); await p.waitForTimeout(250); };
  {
    const fab = await p.locator('.fab').boundingBox(); const vw = p.viewportSize().width;
    ok('add-customer button is centered', Math.abs(fab.x + fab.width/2 - vw/2) < 3);
    const before = await p.locator('.summary .value').first().innerText();
    await drag('.customer >> nth=0', 140);
    ok('swipe row right opens ዱቤ form for that customer', await p.locator('#txnForm').isVisible() && /ዱቤ/.test(await p.locator('.sheet h2').innerText()));
    await p.fill('.item-row >> nth=0 >> [name=iitem]', 'ጨው'); await p.fill('.item-row >> nth=0 >> [name=iprice]', '5'); await p.click('#txnForm .btn-primary');
    ok('ዱቤ saved from list swipe (stays on list)', await p.locator('.summary').isVisible() && (await p.locator('.summary .value').first().innerText()) !== before);
    await p.click('.toast .undo');
    await drag('.customer >> nth=0', -140);
    ok('swipe row left opens payment form', await p.locator('#txnForm').isVisible() && /ክፍያ/.test(await p.locator('.sheet h2').innerText()));
    await drag('.sheet h2', 0, 160);
    ok('swipe sheet down closes it', !(await p.locator('.sheet').isVisible()));
    await drag('.customer >> nth=0', 30);
    ok('short drag does nothing', !(await p.locator('.sheet').isVisible()) && await p.locator('.summary').isVisible());
    await p.waitForTimeout(300); await p.click('.customer >> nth=0');
    const n = await p.locator('.txn').count();
    await drag('.txn >> nth=0', -140);
    ok('swipe entry left asks to delete', await p.locator('[data-confirm]').isVisible());
    await p.click('[data-close]');
    ok('cancel keeps entry', (await p.locator('.txn').count())===n);
    await drag('.balance-card', 180);
    ok('swipe customer page right goes back to list', await p.locator('.summary').isVisible());
  }
  // persistence
  await p.reload(); ok('data survives reload', (await p.locator('.customer').count())===3);
  // backup
  await p.click('[data-action=menu]');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-backup]')]);
  const bpath = out + '/backup.json'; await dl.saveAs(bpath);
  const bj = JSON.parse(fs.readFileSync(bpath,'utf8'));
  ok('backup downloads as valid JSON', bj.customers.length===3 && bj.transactions.length===7, dl.suggestedFilename());
  ok('backup reminder hides after backup', !(await p.locator('[data-notice=backup]').isVisible()));
  // delete then restore
  await p.click('.customer >> nth=0'); await p.click('[data-action=delete-customer]'); await p.click('[data-confirm]');
  ok('delete customer (with confirm)', (await p.locator('.customer').count())===2);
  const selectBackup = async (file) => {
    await p.click('[data-action=menu]');
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-restore]')]);
    await chooser.setFiles(file);
  };
  const currentLedger = () => p.evaluate(() => localStorage.getItem('shemsu-data-v1'));
  const beforeRestore = await currentLedger();
  await selectBackup(bpath);
  const restorePreview = p.locator('[data-restore-preview]');
  await restorePreview.waitFor({ state: 'visible' });
  ok('restore preview shows file counts', /ደንበኞች 3 · ዱቤና ክፍያ 7/.test(await restorePreview.innerText()));
  ok('selecting a backup does not replace the ledger', (await currentLedger())===beforeRestore && (await p.locator('.customer').count())===2);
  await p.click('.sheet [data-close]');
  ok('cancel keeps the existing ledger', (await currentLedger())===beforeRestore && !(await restorePreview.isVisible()));
  await selectBackup(bpath);
  await p.click('[data-confirm-restore]');
  ok('restore from backup brings data back', (await p.locator('.customer').count())===3 && /270\.5/.test(await p.locator('.summary .value').first().innerText()));
  ok('confirmed restore saves a copy of the previous ledger', (await p.evaluate(() => localStorage.getItem('shemsu-data-v1-before-restore')))===beforeRestore);
  const afterRestore = await currentLedger();
  ok('restored ledger matches the exported snapshot', afterRestore===JSON.stringify(bj));
  fs.writeFileSync(out+'/bad.json','{"x":1}');
  await selectBackup(out+'/bad.json');
  await p.getByText('ፋይሉ ትክክለኛ የመጠባበቂያ ፋይል አይደለም').waitFor({ state: 'visible' });
  ok('bad backup file rejected, data kept', (await currentLedger())===afterRestore && !(await restorePreview.isVisible()));
  // XSS safety
  await addCust('<img src=x onerror=window.__x=1>', ''); await p.click('[data-action=back]');
  ok('names are escaped (no script injection)', !(await p.evaluate(()=>window.__x)));
  await p.screenshot({ path: out + '/home.png' });
  // installability
  const cdp = await ctx.newCDPSession(p);
  const ie = await cdp.send('Page.getInstallabilityErrors');
  ok('Chrome installability check', ie.installabilityErrors.length===0, JSON.stringify(ie.installabilityErrors));
  const man = await cdp.send('Page.getAppManifest'); ok('manifest parses w/o errors', man.errors.length===0);
  // offline
  await ctx.setOffline(true); await p.reload();
  ok('works offline after first visit', (await p.locator('.customer').count())===4);
  await txn; await p.click('.customer >> nth=0'); await txn('credit', 10);
  ok('can record ዱቤ while offline', /280\.5/.test(await p.locator('.balance-card .amount').innerText()));
  await ctx.setOffline(false);
  ok('no JS errors', errs.length===0, JSON.stringify(errs));
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e.message); process.exit(1); });
