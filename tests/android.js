// Android smoke test: the app in real Chrome on an Android emulator (GitHub Actions job "android").
// Covers what desktop Chrome in phone mode cannot: Android's own Chrome and fonts, the on-screen
// keyboard, closing and reopening the app, going offline, and picking up a new release.
// Dummy data only. Needs: an emulator/device on adb, and `adb reverse tcp:PORT tcp:PORT`.
// Usage: node tests/android.js SITE_DIR [OUT_DIR]
const { _android } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const adb = (...a) => { try { return execFileSync('adb', a, { encoding: 'utf8' }); } catch (e) { return ''; } }; // host-side adb
const serve = require('./serve');
const SITE = path.resolve(process.argv[2] || '_site');
const OUT = path.resolve(process.argv[3] || 'test-results/android');
const PORT = 8780, BASE = `http://localhost:${PORT}/`;
const CHROME = 'com.android.chrome';
fs.mkdirSync(OUT, { recursive: true });

let fails = 0, shot = 0;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const srv = await serve(SITE, PORT);
  const [device] = await _android.devices();
  if (!device) throw new Error('no Android device on adb');
  const sh = async (cmd) => (await device.shell(cmd)).toString().trim();
  const snap = async (name) => { // whole screen, keyboard and Chrome's toolbar included
    await device.screenshot({ path: path.join(OUT, `${String(++shot).padStart(2, '0')}-${name}.png`) }).catch(() => {});
  };
  console.log(`device: ${device.model()}  Android ${await sh('getprop ro.build.version.release')}  ` +
    `Chrome ${(await sh(`dumpsys package ${CHROME} | grep versionName | head -1`)).replace('versionName=', '')}`);

  for (let i = 0; i < 60 && (await sh('getprop sys.boot_completed')) !== '1'; i++) await sleep(1000);
  await sleep(10000); // a just-booted emulator starts lots of background apps
  await sh('input keyevent 82').catch(() => {}); // unlock the screen
  // A clean Chrome with no saved data, like a new phone.
  await sh(`pm clear ${CHROME}`);
  await sh(`pm grant ${CHROME} android.permission.POST_NOTIFICATIONS`).catch(() => {}); // no permission pop-up over the app
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`); // the phone's localhost:PORT reaches our test server

  let ctx, p, errs, off = { x: 0, y: 0 }, dpr = 1;
  // "Open the app": start Chrome fresh and go to the app, the way tapping the home-screen icon does.
  // Leave the app the way people do (Home button), then Android kills Chrome, as it does on a busy phone.
  const close = async ({ home = true } = {}) => {
    if (home) { await sh('input keyevent 3'); await sleep(3000); }
    if (ctx) await ctx.close().catch(() => {});
    await sh(`am force-stop ${CHROME}`);
    ctx = null;
  };
  const open = async ({ taps = true } = {}) => {
    await close({ home: false });
    ctx = await device.launchBrowser();
    p = ctx.pages()[0] || await ctx.newPage();
    errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('crash', () => console.log('  !! the page crashed'));
    p.on('close', () => console.log('  !! the page was closed'));
    await p.goto(BASE);
    await p.waitForSelector('h1', { timeout: 20000 });
    console.log('  opened:', JSON.stringify(await p.evaluate(() => ({ view: document.querySelector('.cust-name') ? 'customer' : 'home',
      customers: document.querySelectorAll('.customer').length, saved: (localStorage.getItem('shemsu-data-v1') || '').length }))));
    if (taps) await calibrate();
    await p.evaluate(() => addEventListener('touchstart', (e) => { const t = e.touches[0];
      if (!window.__first) window.__first = e.target; // the element the latest tap landed on (tap() clears it)
      window.__lastTouch = [Math.round(t.clientX), Math.round(t.clientY), `${e.target.tagName}.${e.target.className}`]; }, { capture: true, passive: true }));
  };
  // Work out where the web page sits on the screen, so taps can go through Android itself
  // (adb "input tap"). Only real taps make the on-screen keyboard come up.
  const calibrate = async () => {
    // A see-through cover catches one tap at a known screen point, then goes away (the app never sees it).
    // A just-booted emulator is busy, so a tap can get lost: try a few times.
    dpr = await p.evaluate(() => devicePixelRatio);
    const sizes = [...(await sh('wm size')).matchAll(/(\d+)x(\d+)/g)];
    const [w, h] = sizes[sizes.length - 1].slice(1).map(Number);
    const X = Math.round(w / 2), Y = Math.round(h / 2);
    let t = null;
    for (let attempt = 0; attempt < 5 && !t; attempt++) {
      await sh('am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS').catch(() => {});
      await p.evaluate(() => { window.__tap = null; const d = document.createElement('div'); d.id = '__cal';
        d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:transparent';
        d.addEventListener('touchstart', (e) => { window.__tap = [e.touches[0].clientX, e.touches[0].clientY]; e.preventDefault(); }, { passive: false });
        document.body.appendChild(d); });
      await sh(`input tap ${X} ${Y}`);
      for (let i = 0; i < 20 && !t; i++) { await sleep(150); t = await p.evaluate(() => window.__tap); }
      await p.evaluate(() => { const d = document.getElementById('__cal'); if (d) d.remove(); });
      if (!t) { console.log('  tap not seen yet; on screen:', await sh('dumpsys window | grep -m1 mCurrentFocus')); await sleep(2000); }
    }
    if (!t) throw new Error('could not calibrate taps');
    off = { x: X / dpr - t[0], y: Y / dpr - t[1] };
  };
  // Where the element's centre is on screen right now (in CSS px of the visible area).
  const where = (sel) => p.locator(sel).first().evaluate((el) => { const b = el.getBoundingClientRect(); const v = visualViewport;
    return { x: b.x + b.width / 2 - v.offsetLeft, y: b.y + b.height / 2 - v.offsetTop }; });
  // Tap through Android. Chrome keeps moving the page for a moment after the keyboard opens (it resizes,
  // then scrolls the focused box into view), and a tap aimed during that lands somewhere else, often on
  // the keyboard. So: wait until the element stops moving, tap, then check the page felt the touch on
  // that element; if not, tap again.
  const tap = async (sel) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      let r = await where(sel), prev = null;
      for (let i = 0; i < 20 && !(prev && Math.abs(r.x - prev.x) < 1 && Math.abs(r.y - prev.y) < 1); i++) {
        prev = r; await sleep(150); r = await where(sel);
      }
      await p.evaluate(() => { window.__first = null; });
      await sh(`input tap ${Math.round((r.x + off.x) * dpr)} ${Math.round((r.y + off.y) * dpr)}`);
      let hit = null;
      for (let i = 0; i < 10 && hit === null; i++) {
        await sleep(100);
        hit = await p.locator(sel).first().evaluate((el) => window.__first ? el.contains(window.__first) : null).catch(() => true);
      }
      await sleep(300);
      if (hit !== false && hit !== null) return; // landed (or the page changed under it, which means it did)
      console.log(`  tap on ${sel} ${hit === null ? 'never reached the page' : 'landed on another element'}:`,
        JSON.stringify(await p.evaluate(() => window.__lastTouch).catch(() => null)), `aimed at ${Math.round(r.x)},${Math.round(r.y)}`);
      if (hit === false) return; // something else got the tap: tapping again could press it twice
    }
  };
  // Tap a text box and make sure it really has the cursor before typing into it.
  const tapField = async (sel) => {
    for (let i = 0; i < 3; i++) {
      await tap(sel);
      if (await p.locator(sel).first().evaluate((el) => el === document.activeElement)) return true;
      console.log(`  tap on ${sel} missed:`, JSON.stringify(await p.locator(sel).first().evaluate((el) => {
        const b = el.getBoundingClientRect(), v = visualViewport, a = document.activeElement;
        const at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        const d = (e) => e ? `${e.tagName}.${e.className}[${e.getAttribute('name') || ''}]` : null;
        return { rect: [b.x, b.y, b.width, b.height].map(Math.round), vv: [v.offsetTop, v.height, v.scale].map((n) => Math.round(n * 100) / 100),
          at: d(at), active: d(a), lastTouch: window.__lastTouch };
      })), 'offset', JSON.stringify(off));
      // What does Android have on screen at that point?
      const r = await p.locator(sel).first().evaluate((el) => { const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
      const X = Math.round((r[0] + off.x) * dpr), Y = Math.round((r[1] + off.y) * dpr);
      await sh('uiautomator dump /sdcard/ui.xml').catch(() => {});
      const xml = await sh('cat /sdcard/ui.xml').catch(() => '');
      const hits = [...xml.matchAll(/<node [^>]*?(?:text="([^"]*)")[^>]*?(?:resource-id="([^"]*)")[^>]*?class="([^"]*)" package="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)]
        .filter((m) => X >= +m[5] && X <= +m[7] && Y >= +m[6] && Y <= +m[8]).map((m) => `${m[4]}:${m[3].split('.').pop()}#${m[2]}"${m[1].slice(0, 20)}"`);
      console.log(`    screen point ${X},${Y}; keyboard up: ${await keyboardUp()}; under it:`, hits.slice(-4).join(' | '));
      console.log('    ', await sh('dumpsys window | grep -E "mCurrentFocus|mInputMethodWindow" | head -3'));
    }
    return false;
  };
  const keyboardUp = async () => /mInputShown=true|isInputViewShown=true|mIsInputViewShown=true/.test(await sh('dumpsys input_method'));
  const waitKeyboard = async (want = true) => { for (let i = 0; i < 30; i++) { if (await keyboardUp() === want) return true; await sleep(200); } return false; };
  // Put the keyboard away by leaving the field (Android's Esc/Back keys act as the back button in Chrome).
  const hideKeyboard = async () => { await p.evaluate(() => document.activeElement && document.activeElement.blur()); await waitKeyboard(false); await sleep(300); };
  // Is the element fully on screen and not under the keyboard, without the user scrolling?
  const inView = (sel) => p.locator(sel).first().evaluate((el) => {
    const b = el.getBoundingClientRect(), v = visualViewport;
    return { ok: b.height > 0 && b.top >= v.offsetTop - 1 && b.bottom <= v.offsetTop + v.height + 1,
      el: `${Math.round(b.top)}-${Math.round(b.bottom)}`, visible: `${Math.round(v.offsetTop)}-${Math.round(v.offsetTop + v.height)}` };
  });
  const balance = () => p.locator('.balance-card .amount').innerText();

  try {
    // ---------- 1. First open: layout and Amharic fonts on Android's Chrome ----------
    await open();
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.evaluate(() => document.fonts.ready);
    await snap('home-empty');
    const layout = await p.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); return e && e.getBoundingClientRect(); };
      const fab = r('.fab'), h1 = r('h1');
      return { w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth,
        fab: fab && fab.bottom <= innerHeight && fab.top > 0, h1: h1 && h1.top >= 0 };
    });
    ok('page fits the screen width (no sideways scroll)', layout.sw <= layout.w, `${layout.sw} <= ${layout.w}`);
    ok('header and add-customer button on screen', layout.h1 && layout.fab, JSON.stringify(layout));
    const fonts = await p.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')));
    ok("app's Amharic font loaded", fonts.includes('Noto Sans Ethiopic'), JSON.stringify([...new Set(fonts)]));
    const glyphs = await p.evaluate(() => {
      // Amharic text must not fall back to boxes: compare its width with a font that has no Ethiopic.
      const c = document.createElement('canvas').getContext('2d');
      const w = (f) => { c.font = f; return c.measureText('የሰፈር ሱቅ ዱቤ ክፍያ').width; };
      return { app: w("20px 'Noto Sans Ethiopic'"), tofu: w('20px monospace'), latin: (c.font = "20px 'Noto Sans Ethiopic'", c.measureText('abc').width) };
    });
    ok('Amharic letters render with the app font', glyphs.app > 0 && Math.abs(glyphs.app - glyphs.tofu) > 1, JSON.stringify(glyphs));

    // ---------- 2. Add a customer and a ዱቤ with real taps and the on-screen keyboard ----------
    const h0 = await p.evaluate(() => innerHeight);
    await tap('[data-action=add-customer]');
    ok('new-customer form opens on a tap', await p.locator('#customerForm').isVisible());
    ok('keyboard comes up for the name', await waitKeyboard());
    await sleep(600); await snap('keyboard-new-customer');
    await p.fill('#customerForm [name=name]', 'ሙከራ ደንበኛ'); // Amharic via the page; Android's adb can't type it
    ok('phone box takes a tap', await tapField('#customerForm [name=phone]')); await sh('input text 0911000000'); await sleep(300);
    ok('phone typed with the keyboard', (await p.inputValue('#customerForm [name=phone]')) === '0911000000');
    let v = await inView('#customerForm .btn-primary');
    ok('"ጨምር" (add) button not hidden by the keyboard', v.ok, JSON.stringify(v));
    const vh = await p.evaluate(() => [innerHeight, Math.round(visualViewport.height)]);
    console.log(`  keyboard: page height ${h0} -> ${vh[0]}, visible ${vh[1]}`);
    await hideKeyboard();
    await tap('#customerForm .btn-primary');
    ok('customer saved, detail page shows the name', (await p.locator('.cust-name').innerText().catch(() => '')) === 'ሙከራ ደንበኛ');

    await tap('[data-action=add-payment]'); // payment form: the amount box is focused first
    ok('keyboard comes up for the amount', await waitKeyboard());
    await sleep(600); await snap('keyboard-payment');
    v = await inView('#txnForm [name=amount]');
    ok('amount box not hidden by the keyboard', v.ok, JSON.stringify(v));
    v = await inView('#txnForm .btn-primary');
    ok('"ክፍያ መዝግብ" (save payment) button not hidden by the keyboard', v.ok, JSON.stringify(v));
    await hideKeyboard(); await tap('#txnForm [data-close]');
    ok('cancel closes the payment form', await p.locator('#txnForm').count() === 0);

    await tap('[data-action=add-credit]');
    ok('ዱቤ form opens on a tap', await p.locator('#txnForm .item-row').isVisible());
    await p.fill('#txnForm .item-row >> nth=0 >> [name=iitem]', 'ስኳር');
    ok('quantity box takes a tap', await tapField('#txnForm .item-row >> nth=0 >> [name=iqty]'));
    await sh('input keyevent 67'); await sh('input text 2');
    ok('price box takes a tap', await tapField('#txnForm .item-row >> nth=0 >> [name=iprice]'));
    ok('keyboard comes up for the price', await waitKeyboard());
    await sh('input text 125'); await sleep(400); await snap('keyboard-debt');
    ok('price typed with the number keyboard, total = 250', /^250 ብር$/.test(await p.locator('[data-total]').innerText()), await p.locator('[data-total]').innerText());
    v = await inView('#txnForm .btn-primary');
    ok('"ዱቤ መዝግብ" (save ዱቤ) button not hidden by the keyboard', v.ok, JSON.stringify(v));
    await hideKeyboard();
    await tap('#txnForm .btn-primary');
    ok('ዱቤ saved: balance 250', /250 ብር/.test(await balance()), await balance());
    await snap('customer-250');

    // ---------- 3. Close the app completely and open it again: ledger still there ----------
    await close();
    await open();
    ok('after closing Chrome: customer still on the list', await p.locator('.customer', { hasText: 'ሙከራ ደንበኛ' }).isVisible());
    ok('after closing Chrome: balance still 250', /250/.test(await p.locator('.customer', { hasText: 'ሙከራ ደንበኛ' }).innerText({ timeout: 3000 }).catch(() => '')));

    // ---------- 4. Offline: no network and no server, the app still opens and saves ----------
    await sh('cmd connectivity airplane-mode enable').catch(() => {});
    adb('reverse', '--remove', `tcp:${PORT}`); // the "website" is unreachable now
    await close();
    await open();
    await snap('offline-home');
    ok('offline: app opens with the ledger', await p.locator('.customer', { hasText: 'ሙከራ ደንበኛ' }).isVisible());
    ok('offline: Amharic font still loaded', await p.evaluate(() => document.fonts.check("16px 'Noto Sans Ethiopic'", 'ሱቅ')));
    await tap('.customer >> nth=0');
    await tap('[data-action=add-payment]');
    await waitKeyboard(); await sh('input text 50'); await hideKeyboard();
    await tap('#txnForm .btn-primary');
    ok('offline: payment saved, balance 200', /200 ብር/.test(await balance()), await balance());
    await sh('cmd connectivity airplane-mode disable').catch(() => {});
    adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);

    // ---------- 5. A new release: one open of the app is enough to get it, data kept ----------
    const cur = await p.evaluate(() => document.querySelector('meta[name=app-version]').content);
    const next = `${cur}n`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-'));
    fs.cpSync(SITE, dir, { recursive: true });
    for (const f of ['sw.js', 'index.html']) { const file = path.join(dir, f); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split(cur).join(next)); }
    srv.root = dir;
    await close();
    await open({ taps: false });
    let shown = null;
    for (let i = 0; i < 60 && shown !== next; i++) { await sleep(500); shown = await p.evaluate(() => document.querySelector('meta[name=app-version]').content).catch(() => null); }
    ok('one open: the new release shows up by itself', shown === next, `${cur} -> ${shown}`);
    await p.waitForSelector('.customer', { timeout: 10000 }).catch(() => {});
    ok('after the update: ledger kept (balance 200)', /200/.test(await p.locator('.customer', { hasText: 'ሙከራ ደንበኛ' }).innerText().catch(() => '')));
    await snap('updated-home');

    ok('no errors in the page', errs.length === 0, JSON.stringify(errs.slice(0, 5)));

    // ---------- 6. Chrome killed seconds after a save, while the app is still open ----------
    // (phone switched off, battery dies, Chrome crashes). Android keeps recent localStorage writes in
    // memory until the app goes to the background; the app's IndexedDB copy must bring them back.
    for (const wait of [1000, 6000]) {
      await open();
      await tap('.customer >> nth=0');
      await tap('[data-action=add-payment]'); await waitKeyboard(); await sh('input text 10'); await hideKeyboard();
      await tap('#txnForm .btn-primary');
      const after = await balance();
      await sleep(wait);
      await close({ home: false });
      await open({ taps: false });
      await sleep(1000);
      await p.locator('.customer >> nth=0').click();
      ok(`killed ${wait / 1000}s after saving: the payment is still there (${after})`, (await balance().catch(() => '')) === after, await balance().catch(() => ''));
    }
  } catch (e) {
    fails++; console.log('FAIL  test stopped:', e.message.split('\n')[0]);
    await snap('stopped');
    // What Android saw (Chrome crashes, activity changes) in the last moments.
    console.log((await sh('logcat -d -t 400').catch(() => '')).split('\n')
      .filter((l) => /chrom|ActivityTaskManager|ActivityManager|FATAL|crash|Tombstone|lowmemory|InputMethod/i.test(l)).slice(-60).join('\n'));
  } finally {
    await sh('cmd connectivity airplane-mode disable').catch(() => {});
    if (ctx) await ctx.close().catch(() => {});
    await device.close().catch(() => {});
    srv.server.close();
  }
  console.log(fails ? `${fails} ANDROID CHECK(S) FAILED` : 'ANDROID SMOKE TEST PASSED');
  process.exit(fails ? 1 : 0);
})();
