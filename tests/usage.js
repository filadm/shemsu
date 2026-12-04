// Usage counts + analytics: only counts leave the phone, at most once a day, only from sefersuq.com,
// and nothing at all when turned off or on test copies.
// Usage: node tests/usage.js SITE_DIR
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const SITE = path.resolve(process.argv[2] || '_site');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let fails = 0;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
(async () => {
  const b = await chromium.launch();
  // Pretend to be the real site: serve the built files as https://sefersuq.com
  const ctx = await b.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
  const posts = [], beacons = [], other = [];
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.host === 'sefersuq.com') {
      const f = path.join(SITE, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname);
      if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream' });
    }
    if (u.host === 'api.sefersuq.com') {
      posts.push({ method: route.request().method(), body: route.request().postData() || '', headers: route.request().headers() });
      return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': 'https://sefersuq.com' } });
    }
    if (u.host === 'static.cloudflareinsights.com') { beacons.push(u.href); return route.fulfill({ status: 200, body: '', contentType: 'text/javascript' }); }
    other.push(u.href); return route.abort();
  });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('https://sefersuq.com/');
  // Use the app: 1 customer, 2 ዱቤ, 1 payment
  await p.click('[data-action=add-customer]');
  await p.fill('#customerForm [name=name]', 'ሚስጥራዊ ስም'); await p.fill('#customerForm [name=phone]', '0911987654');
  await p.click('#customerForm .btn-primary');
  for (const [item, price] of [['ስኳር', 777], ['ዘይት', 333]]) {
    await p.click('[data-action=add-credit]');
    await p.fill('.item-row >> nth=0 >> [name=iitem]', item); await p.fill('.item-row >> nth=0 >> [name=iqty]', '1'); await p.fill('.item-row >> nth=0 >> [name=iprice]', String(price));
    await p.click('#txnForm .btn-primary');
  }
  await p.click('[data-action=add-payment]'); await p.fill('#txnForm [name=amount]', '555'); await p.click('#txnForm .btn-primary');
  await p.waitForTimeout(3500);
  ok('one report sent to api.sefersuq.com', posts.length === 1 && posts[0].method === 'POST', JSON.stringify(posts.map((x) => x.body)));
  const body = posts[0] ? posts[0].body : '';
  let data = {}; try { data = JSON.parse(body); } catch {}
  ok('report is tiny (< 1 KB)', body.length > 0 && body.length < 1024, `${body.length} bytes`);
  ok('report has the right counts', data.c && data.c.open_web === 1 && data.c.cust === 1 && data.c.debt === 2 && data.c.pay === 1, JSON.stringify(data.c));
  ok('report has only version + counts', JSON.stringify(Object.keys(data).sort()) === '["c","v"]' && Object.values(data.c || {}).every(Number.isInteger));
  ok('no names, phones, items or amounts in the report', !/ሚስጥራዊ|0911987654|ስኳር|ዘይት|777|333|555|1110/.test(body));
  ok('no cookies or referrer sent', !posts[0] || (!posts[0].headers.cookie && !posts[0].headers.referer));
  ok('Cloudflare Web Analytics beacon loaded once', beacons.length === 1);
  ok('beacon carries the site token', await p.evaluate(() => JSON.parse(document.querySelector('script[data-cf-beacon]').dataset.cfBeacon).token.length === 32));
  ok('counts reset after a successful send', await p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('shemsu-usage-v1')).c).every((n) => n === 0)));
  // Same day: no second report
  await p.reload(); await p.waitForTimeout(3500);
  ok('no second report the same day', posts.length === 1);
  // Next day: sends again
  await p.evaluate(() => { const u = JSON.parse(localStorage.getItem('shemsu-usage-v1')); u.sent = Date.now() - 25 * 3600e3; localStorage.setItem('shemsu-usage-v1', JSON.stringify(u)); });
  await p.reload(); await p.waitForTimeout(3500);
  ok('next day sends again (only the new opens)', posts.length === 2 && JSON.parse(posts[1].body).c.open_web === 2, posts[1] && posts[1].body);
  // The ☰ setting is hidden for now (SHOW_USAGE_SETTING = false); an "off" saved earlier is still honored.
  await p.click('[data-action=menu]');
  ok('menu has no usage-counts setting (hidden for now)', (await p.locator('[data-usage]').count()) === 0 && /ስሪት/.test(await p.locator('.sheet').innerText()));
  await p.click('.sheet-backdrop', { position: { x: 5, y: 5 } }).catch(() => {});
  await p.evaluate(() => localStorage.setItem('shemsu-usage-v1', JSON.stringify({ off: true })));
  await p.evaluate(() => { const u = JSON.parse(localStorage.getItem('shemsu-usage-v1')); u.sent = 0; localStorage.setItem('shemsu-usage-v1', JSON.stringify(u)); });
  const before = [posts.length, beacons.length];
  await p.reload(); await p.waitForTimeout(3500);
  ok('when off: nothing sent, no analytics', posts.length === before[0] && beacons.length === before[1]);
  ok('when off: nothing counted', await p.evaluate(() => !JSON.parse(localStorage.getItem('shemsu-usage-v1')).c));
  ok('no other outside requests', other.length === 0, JSON.stringify(other));
  ok('no JS errors', errs.length === 0, JSON.stringify(errs));
  await ctx.close();
  // A test copy (localhost / staging) never sends anything
  const serve = require('./serve');
  const srv = await serve(SITE, 8793);
  const ctx2 = await b.newContext({ ...devices['Pixel 7'] });
  const out = []; ctx2.on('request', (r) => { if (!r.url().startsWith('http://localhost:8793/')) out.push(r.url()); });
  const p2 = await ctx2.newPage();
  await p2.goto('http://localhost:8793/'); await p2.evaluate(() => localStorage.setItem('shemsu-usage-v1', JSON.stringify({ c: { debt: 5 } })));
  await p2.reload(); await p2.waitForTimeout(3500);
  ok('test copies send nothing anywhere', out.length === 0, JSON.stringify(out));
  srv.server.close();
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
