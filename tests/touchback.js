const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8765/';
(async () => {
  const b = await chromium.launch();
  let fails = 0;
  for (const dev of ['Pixel 7', 'iPhone 14']) {
    const ctx = await b.newContext({ ...devices[dev] }); const p = await ctx.newPage();
    await p.goto(BASE);
    await p.evaluate(() => { localStorage.setItem('shemsu-data-v1', JSON.stringify({customers:[{id:'a',name:'አበበ',phone:'',createdAt:new Date().toISOString()}],transactions:[{id:'t',customerId:'a',type:'credit',amount:50,note:'',date:new Date().toISOString()}]})); });
    await p.reload(); await p.click('.customer'); await p.waitForSelector('.cust-name');
    const events = []; await p.exposeFunction('logEv', (e) => events.push(e));
    await p.evaluate(() => ['pointerdown','pointermove','pointerup','pointercancel'].forEach(t => document.addEventListener(t, (e) => { if (t !== 'pointermove') window.logEv(t); }, true)));
    const cdp = await ctx.newCDPSession(p);
    const touchDrag = async (x, y, dx, dy) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 12; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx*i/12, y: y + dy*i/12 }] }); await p.waitForTimeout(16); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(400);
    };
    for (const [where, sel] of [['balance card', '.balance-card'], ['history entry', '.txn'], ['empty area', '.danger-zone']]) {
      if (!(await p.locator('.cust-name').isVisible())) { await p.click('.customer'); await p.waitForSelector('.cust-name'); }
      events.length = 0;
      const bb = await p.locator(sel).first().boundingBox();
      await touchDrag(60, bb.y + bb.height/2, 200, 10);
      const back = await p.locator('.summary').isVisible();
      if (!back) fails++;
      console.log(`${dev} | touch swipe right on ${where}: ${back ? 'WENT BACK' : 'STAYED'} | events: ${[...new Set(events)].join(',')}`);
    }
    // long history: vertical touch scroll must still work on the customer page
    if (!(await p.locator('.cust-name').isVisible())) { await p.click('.customer'); await p.waitForSelector('.cust-name'); }
    await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('shemsu-data-v1')); for (let i=0;i<25;i++) d.transactions.push({id:'x'+i,customerId:'a',type:'credit',amount:1,note:'',date:new Date().toISOString()}); localStorage.setItem('shemsu-data-v1', JSON.stringify(d)); });
    await p.reload(); await p.click('.customer'); await p.waitForSelector('.cust-name');
    await touchDrag(200, 600, 5, -350);
    const scrolled = await p.evaluate(() => scrollY) > 100, still = await p.locator('.cust-name').count() === 1;
    if (!(scrolled && still)) fails++;
    console.log(`${dev} | vertical touch scroll on customer page: ${scrolled && still ? 'OK' : 'BROKEN'}`);
    // phone back button / back gesture returns to the list
    await p.evaluate(() => scrollTo(0,0));
    await p.goBack(); await p.waitForTimeout(300);
    let ok = await p.locator('.summary').isVisible() && p.url().startsWith(BASE);
    await p.click('.customer'); await p.waitForSelector('.cust-name'); await p.goBack(); await p.waitForTimeout(300);
    ok = ok && await p.locator('.summary').isVisible();
    if (!ok) fails++;
    console.log(`${dev} | phone back button returns to list: ${ok ? 'OK' : 'BROKEN'}`);
    await ctx.close();
  }
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error("CRASH", e.message); process.exit(1); });
