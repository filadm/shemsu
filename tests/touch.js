const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8765/';
let fails = 0;
const check = (name, cond) => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['Pixel 7'] }); const p = await ctx.newPage();
  await p.goto(BASE);
  await p.evaluate(() => { const cs=[]; const ts=[]; for (let i=0;i<15;i++){cs.push({id:'c'+i,name:'ደንበኛ '+i,phone:'',createdAt:new Date().toISOString()}); ts.push({id:'t'+i,customerId:'c'+i,type:'credit',amount:10+i,note:'',date:new Date().toISOString()});} localStorage.setItem('shemsu-data-v1', JSON.stringify({customers:cs,transactions:ts})); });
  await p.reload(); await p.waitForTimeout(300);
  const cdp = await ctx.newCDPSession(p);
  const touchDrag = async (x, y, dx, dy) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx*i/10, y: y + dy*i/10 }] }); await p.waitForTimeout(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(400);
  };
  const bb = await p.locator('.customer').nth(1).boundingBox();
  await touchDrag(bb.x+bb.width/2, bb.y+bb.height/2, 0, -300);
  check('vertical touch scroll on list (no sheet opens)', await p.evaluate(()=>scrollY) > 50 && !(await p.locator('.sheet').isVisible()));
  const bb2 = await p.locator('.customer').nth(4).boundingBox();
  await touchDrag(bb2.x+60, bb2.y+bb2.height/2, 150, 8);
  check('touch swipe right on a row opens ዱቤ form', await p.locator('#txnForm').isVisible());
  const sb = await p.locator('.sheet h2').boundingBox();
  await touchDrag(sb.x+100, sb.y+10, 0, 200);
  check('touch swipe down closes the form', !(await p.locator('.sheet').isVisible()));
  await b.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error("CRASH", e.message); process.exit(1); });
