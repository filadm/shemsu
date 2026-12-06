// iOS smoke test: the app in real Mobile Safari on an iOS Simulator (GitHub Actions job "ios").
// Covers what desktop browsers cannot: Safari's own WebKit and fonts on iPhone, the on-screen
// keyboard, closing and reopening Safari, no network, picking up a new release, the iOS edge swipe,
// and the iPhone-only parts of the app (install tip, SMS link format).
// Dummy data only. Drives Safari through Appium's XCUITest driver: taps and typing go through iOS
// itself (only real taps bring up the keyboard), page checks run as JavaScript in the page.
// Needs: an Appium server with the xcuitest driver on APPIUM_URL, and a booted simulator (IOS_UDID).
// Usage: node tests/ios.js SITE_DIR [OUT_DIR]
const { remote } = require('webdriverio');
const fs = require('fs'), path = require('path'), os = require('os');
const serve = require('./serve');
const SITE = path.resolve(process.argv[2] || '_site');
const OUT = path.resolve(process.argv[3] || 'test-results/ios');
const PORT = 8781, BASE = `http://localhost:${PORT}/`; // the simulator shares the Mac's network
const SAFARI = 'com.apple.mobilesafari';
const APPIUM = new URL(process.env.APPIUM_URL || 'http://127.0.0.1:4723');
fs.mkdirSync(OUT, { recursive: true });

let fails = 0, shot = 0;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let srv = await serve(SITE, PORT);
  let root = SITE;
  const serverDown = async () => { srv.server.closeAllConnections(); await new Promise((r) => srv.server.close(r)); };
  const serverUp = async () => { srv = await serve(root, PORT); };

  const start = (prebuilt) => remote({
    hostname: APPIUM.hostname, port: +APPIUM.port, path: '/', logLevel: 'warn', connectionRetryTimeout: 600000,
    capabilities: {
      platformName: 'iOS', browserName: 'Safari',
      'appium:automationName': 'XCUITest',
      'appium:udid': process.env.IOS_UDID,
      ...(process.env.IOS_VERSION ? { 'appium:platformVersion': process.env.IOS_VERSION } : {}),
      'appium:safariInitialUrl': BASE,
      'appium:forceSimulatorSoftwareKeyboardPresence': true, // the on-screen keyboard, as on a phone
      'appium:newCommandTimeout': 600,
      'appium:wdaLaunchTimeout': 300000, 'appium:wdaConnectionTimeout': 300000,
      'appium:simulatorStartupTimeout': 300000,
      'appium:webviewConnectTimeout': 30000,
      ...(prebuilt ? { 'appium:usePreinstalledWDA': true, 'appium:prebuiltWDAPath': prebuilt } : {}),
    },
  });
  let drv;
  try { drv = await start(process.env.WDA_APP); } catch (e) {
    if (!process.env.WDA_APP) throw e;
    console.log('  prebuilt WebDriverAgent did not start, building it instead:', e.message.split('\n')[0]);
    drv = await start(null);
  }

  // ----- contexts: NATIVE_APP for taps/keyboard (iOS itself), a WEBVIEW for reading the page -----
  let current = null, web = null;
  const use = async (ctx) => { if (current !== ctx) { await drv.switchAppiumContext(ctx); current = ctx; } };
  const native = () => use('NATIVE_APP');
  const js = async (fn, ...args) => { await use(web); return drv.execute(fn, ...args); };
  const snap = async (name) => { // the whole simulator screen, keyboard and Safari's bars included
    try { await native(); await drv.saveScreenshot(path.join(OUT, `${String(++shot).padStart(2, '0')}-${name}.png`)); } catch (e) { console.log('  (screenshot failed)', e.message.split('\n')[0]); }
  };
  const until = async (fn, ms = 10000, step = 250) => { const end = Date.now() + ms; let v; while (!(v = await fn().catch(() => false)) && Date.now() < end) await sleep(step); return v; };

  // Find Safari's tab with our app and read the page from it.
  let visit = '';
  const attach = async () => {
    web = null;
    const found = await until(async () => {
      await native();
      const list = await drv.execute('mobile: getContexts', { waitForWebviewMs: 3000 });
      const pages = list.filter((c) => c.id !== 'NATIVE_APP' && String(c.url || '').startsWith(BASE + visit));
      return pages.length ? pages[pages.length - 1] : false;
    }, 40000, 1000);
    if (!found) throw new Error('could not find the app page in Safari');
    web = found.id;
    await use(web);
    current = web;
    await drv.execute(() => { if (window.__errs) return; window.__errs = []; window.__seen = [];
      const d = (e) => e ? `${e.tagName}.${String(e.className).split(' ')[0]}` : '-';
      for (const t of ['touchstart', 'touchend', 'click']) addEventListener(t, (e) => { const p = e.changedTouches ? e.changedTouches[0] : e;
        if (t === 'touchstart' && !window.__first) window.__first = e.target;
        window.__seen.push(`${t}@${Math.round(p.clientX)},${Math.round(p.clientY)}:${d(e.target)}`); if (window.__seen.length > 6) window.__seen.shift(); }, { capture: true, passive: true });
      addEventListener('error', (e) => window.__errs.push(String(e.message)));
      addEventListener('unhandledrejection', (e) => window.__errs.push(String(e.reason))); }).catch(() => {});
  };
  const errs = [];
  const collectErrors = async () => { if (web) errs.push(...(await js(() => window.__errs || []).catch(() => []))); };
  const state = () => js(() => ({ view: document.querySelector('.cust-name') ? 'customer' : 'home',
    customers: document.querySelectorAll('.customer').length, saved: (localStorage.getItem('shemsu-data-v1') || '').length }));

  // "Open the app": start Safari fresh and go to the app, like tapping a bookmark or the home-screen icon.
  // "Close": swipe Safari away (iOS ends the process), as people do and as iOS does to apps in the background.
  const close = async ({ home = true } = {}) => {
    await collectErrors();
    await native();
    if (home) { await drv.execute('mobile: pressButton', { name: 'home' }).catch(() => {}); await sleep(2000); }
    await drv.execute('mobile: terminateApp', { bundleId: SAFARI }).catch(() => {});
    current = null; web = null;
  };
  const open = async () => {
    await close({ home: false });
    await sleep(1000);
    // Each open gets its own ?v= so we read the tab Safari is showing now, not an older tab of the app
    // (Safari keeps those, and they don't get any taps).
    visit = `?v=${Date.now()}`;
    await drv.execute('mobile: deepLink', { url: BASE + visit, bundleId: SAFARI });
    await attach();
    await until(() => js(() => !!document.querySelector('h1')), 20000);
    console.log('  opened:', JSON.stringify(await state()));
    await calibrate();
  };

  // Where the web page sits on the screen, so taps can go through iOS (XCUITest taps in screen points).
  let wv = { x: 0, y: 0 }, off = { x: 0, y: 0 };
  const calibrate = async () => {
    await native();
    // Safari has several web views (its own UI too): the page is the biggest one on screen.
    let best = null;
    for (const el of await drv.$$('-ios class chain:**/XCUIElementTypeWebView')) {
      const r = await drv.getElementRect(el.elementId).catch(() => null);
      if (r && r.width > 0 && r.height > 0 && (!best || r.width * r.height > best.width * best.height)) best = r;
    }
    if (!best) throw new Error('no web view on screen');
    wv = best;
    off = { x: 0, y: 0 };
    // A see-through cover catches one tap at a known point, then goes away (the app never sees it).
    for (let attempt = 0; attempt < 4; attempt++) {
      const want = await js(() => { window.__tap = null; const d = document.createElement('div'); d.id = '__cal';
        d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:transparent';
        d.addEventListener('touchstart', (e) => { const t = e.touches[0]; window.__tap = [t.clientX, t.clientY]; e.preventDefault(); d.remove(); }, { passive: false });
        document.body.appendChild(d); return [Math.round(innerWidth / 2), Math.round(innerHeight / 2)]; });
      await screenTap(want[0], want[1]);
      const got = await until(() => js(() => window.__tap), 2000);
      await js(() => { const d = document.getElementById('__cal'); if (d) d.remove(); });
      if (got) { off = { x: off.x + want[0] - got[0], y: off.y + want[1] - got[1] }; break; }
      if (attempt === 3) console.log('  calibration: the page never felt the tap');
    }
    console.log(`  calibration: web view ${JSON.stringify(wv)}; correction ${off.x},${off.y}; page ${JSON.stringify(await js(() => [innerWidth, innerHeight, visualViewport.offsetTop, visualViewport.scale]))}`);
  };
  // A page point (CSS px, as getBoundingClientRect gives it) to a screen point. On iOS 26 the
  // visualViewport numbers are not reliable while the keyboard is up (offsetTop says the page moved
  // when it did not), so map page -> screen directly and check every tap against where the page felt it.
  const toScreen = (cx, cy) => [Math.round(wv.x + cx + off.x), Math.round(wv.y + cy + off.y)];
  const screenTap = async (cx, cy) => {
    const [x, y] = toScreen(cx, cy);
    await native();
    await drv.execute('mobile: tap', { x, y });
    return [x, y];
  };
  const keyboardTop = async () => { await native(); const k = await drv.$$('-ios class chain:**/XCUIElementTypeKeyboard');
    if (!k.length) return null; const r = await drv.getElementRect(k[0].elementId).catch(() => null); return r ? r.y : null; };
  const rectOf = (sel, i = 0) => js((s, i) => { const e = document.querySelectorAll(s)[i]; if (!e) return null;
    const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }, sel, i);
  // Bring the element where a finger can reach it: on the page, and not under the keyboard.
  const reach = async (sel, i = 0) => {
    let r = await rectOf(sel, i); if (!r) return null;
    const kb = await keyboardTop();
    const top = toScreen(0, r[1])[1], bottom = toScreen(0, r[1] + r[3])[1];
    const ih = await js(() => innerHeight);
    const limit = Math.min(kb !== null ? kb : Infinity, toScreen(0, ih)[1]) - 8;
    if (top < wv.y + off.y || bottom > limit) {
      await js((s, i, dy) => { const e = document.querySelectorAll(s)[i]; const sc = e.closest('.sheet') || document.scrollingElement;
        const before = sc.scrollTop; sc.scrollTop += dy; if (sc.scrollTop === before) window.scrollBy(0, dy); },
        sel, i, bottom > limit ? bottom - limit + 20 : top - (wv.y + off.y) - 20);
      await sleep(300);
      r = await rectOf(sel, i);
    }
    // Something floating on top (the add-customer button over the list)? Scroll it out from under it.
    const covered = await js((s, i) => { const e = document.querySelectorAll(s)[i]; const b = e.getBoundingClientRect();
      const at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!at && !e.contains(at); }, sel, i);
    if (covered) {
      await js((s, i) => document.querySelectorAll(s)[i].scrollIntoView({ block: 'center' }), sel, i);
      await sleep(400);
      r = await rectOf(sel, i);
    }
    return r;
  };
  // Tap an element with a real finger tap. If the page felt the touch somewhere else, learn the
  // difference and tap again (only when the first touch missed the element, so nothing is pressed twice).
  const tap = async (sel, i = 0) => {
    if (!(await until(() => rectOf(sel, i), 5000))) throw new Error(`nothing to tap: ${sel}`);
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await reach(sel, i);
      const c = [r[0] + r[2] / 2, r[1] + r[3] / 2];
      await js(() => { window.__seen = []; window.__first = null; });
      const at = await screenTap(c[0], c[1]);
      await sleep(500);
      const seen = await js(() => window.__seen || []).catch(() => null);
      const first = (seen || []).map((t) => /^touchstart@(-?\d+),(-?\d+)/.exec(t)).find(Boolean);
      console.log(`  tap ${sel}${i ? `[${i}]` : ''}: page ${c.map(Math.round)} -> screen ${at}; page got ${seen ? seen.join(' ') || 'nothing' : '(page changed)'}`);
      if (!seen) return; // the tap navigated (new page): it landed
      if (first) {
        const gx = +first[1], gy = +first[2];
        const inside = await js((s, i) => !!window.__first && document.querySelectorAll(s)[i].contains(window.__first), sel, i).catch(() => true);
        if (Math.abs(gx - c[0]) > 3 || Math.abs(gy - c[1]) > 3) { off = { x: off.x + c[0] - gx, y: off.y + c[1] - gy }; console.log(`    learned: correction now ${off.x},${off.y}`); }
        if (inside) return;
      } else if (attempt === 0) {
        console.log('    the page felt nothing: recalibrating');
        await calibrate();
      }
    }
  };
  const focused = (sel, i = 0) => js((s, i) => document.querySelectorAll(s)[i] === document.activeElement, sel, i);
  const tapField = async (sel, i = 0) => {
    for (let k = 0; k < 3; k++) {
      await tap(sel, i);
      if (await focused(sel, i)) return true;
      console.log(`  tap on ${sel} missed:`, JSON.stringify(await js((s, i) => { const el = document.querySelectorAll(s)[i];
        const b = el.getBoundingClientRect(), v = visualViewport, a = document.activeElement;
        const d = (e) => e ? `${e.tagName}.${e.className}[${e.getAttribute('name') || ''}]` : null;
        return { rect: [b.x, b.y, b.width, b.height].map(Math.round), vv: [v.offsetTop, v.height, v.scale].map((n) => Math.round(n * 100) / 100),
          at: d(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)), active: d(a) }; }, sel, i)));
    }
    return false;
  };
  // The on-screen keyboard, as iOS reports it.
  const keyboardUp = async () => { await native(); const k = await drv.$$('-ios class chain:**/XCUIElementTypeKeyboard');
    return k.length > 0 && await k[0].isDisplayed().catch(() => true); };
  const waitKeyboard = async (want = true) => !!(await until(async () => (await keyboardUp()) === want, 6000, 300));
  // Type with the on-screen keyboard into whatever has the cursor ("\b" is the delete key).
  const type = async (text) => {
    await native();
    const [f] = await drv.$$('-ios predicate string:hasKeyboardFocus == 1');
    if (f) return f.addValue(text);
    for (const ch of text) { // fall back to tapping the keys one by one
      const [k] = await drv.$$(`-ios predicate string:type == "XCUIElementTypeKey" AND name ==[c] "${ch === '\b' ? 'delete' : ch}"`);
      if (!k) { console.log(`  no key "${ch}" on the keyboard (no text box has the cursor?)`); return; }
      await k.click(); await sleep(80);
    }
  };
  // Put the keyboard away by leaving the field.
  const hideKeyboard = async () => { await js(() => document.activeElement && document.activeElement.blur()); await waitKeyboard(false); await sleep(400); };
  // Is the element fully on screen and not under the keyboard, without the user scrolling?
  // Uses the keyboard's frame from iOS and the page area on screen.
  const inView = async (sel) => {
    const r = await rectOf(sel);
    const top = toScreen(0, r[1])[1], bottom = toScreen(0, r[1] + r[3])[1];
    const kb = await keyboardTop();
    const vv = await js(() => [visualViewport.offsetTop, visualViewport.height, innerHeight].map(Math.round));
    const floor = Math.min(kb !== null ? kb : Infinity, toScreen(0, vv[2])[1]);
    return { ok: r[3] > 0 && top >= wv.y + off.y - 1 && bottom <= floor + 1, screen: `${top}-${bottom}`,
      keyboardTop: kb, pageTop: Math.round(wv.y + off.y), visualViewport: vv };
  };
  const text = (sel) => js((s) => { const e = document.querySelector(s); return e ? e.innerText : ''; }, sel);
  const balance = () => text('.balance-card .amount');
  const custText = () => js(() => { const e = [...document.querySelectorAll('.customer')].find((x) => x.innerText.includes('ሙከራ ደንበኛ')); return e ? e.innerText : ''; });
  const setVal = (sel, v, i = 0) => js((s, v, i) => { const e = document.querySelectorAll(s)[i]; if (!e) return false;
    e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, sel, v, i); // Amharic: iOS's English keyboard can't type it

  try {
    const caps = drv.capabilities;
    console.log(`device: ${caps.deviceName || ''}  iOS ${caps.platformVersion || ''}`);
    // ---------- 1. First open: layout, Amharic fonts and the iPhone-only parts ----------
    await attach();
    await until(() => js(() => !!document.querySelector('h1')), 20000);
    await calibrate();
    console.log('  user agent:', await js(() => navigator.userAgent));
    ok('offline helper (service worker) running', !!(await until(() => js(() => !!navigator.serviceWorker.controller), 15000)));
    await until(() => js(() => document.fonts.status === 'loaded'), 10000);
    await snap('home-empty');
    const layout = await js(() => {
      const r = (s) => { const e = document.querySelector(s); return e && e.getBoundingClientRect(); };
      const fab = r('.fab'), h1 = r('h1');
      return { w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth,
        fab: !!fab && fab.bottom <= innerHeight && fab.top > 0, h1: !!h1 && h1.top >= 0 };
    });
    ok('page fits the screen width (no sideways scroll)', layout.sw <= layout.w, `${layout.sw} <= ${layout.w}`);
    ok('header and add-customer button on screen', layout.h1 && layout.fab, JSON.stringify(layout));
    const fonts = await js(() => [...new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')))]);
    ok("app's Amharic font loaded", fonts.includes('Noto Sans Ethiopic'), JSON.stringify(fonts));
    const glyphs = await js(() => {
      // Amharic text must render with the app's font, not a fallback: compare widths with a font that has no Ethiopic.
      const c = document.createElement('canvas').getContext('2d');
      const w = (f) => { c.font = f; return c.measureText('የሰፈር ሱቅ ዱቤ ክፍያ').width; };
      return { app: w("20px 'Noto Sans Ethiopic'"), mono: w('20px monospace'), check: document.fonts.check("16px 'Noto Sans Ethiopic'", 'ሱቅ'),
        h1: getComputedStyle(document.querySelector('h1')).fontFamily };
    });
    ok('Amharic letters render with the app font', glyphs.app > 0 && glyphs.check && Math.abs(glyphs.app - glyphs.mono) > 1, JSON.stringify(glyphs));
    const ios = await js(() => ({ isIOS: typeof IS_IOS !== 'undefined' && IS_IOS, standalone: typeof IS_STANDALONE !== 'undefined' && IS_STANDALONE,
      tip: (document.querySelector('.notice.tip') || {}).innerText || '', persisted: typeof env !== 'undefined' ? env.persisted : null }));
    ok('app knows it is on an iPhone', ios.isIOS === true, JSON.stringify({ standalone: ios.standalone, persisted: ios.persisted }));
    ok('iPhone install tip shown ("Add to Home Screen")', /Add to Home Screen/.test(ios.tip));

    // ---------- 2. Add a customer, a ዱቤ and a payment with real taps and the on-screen keyboard ----------
    const h0 = await js(() => innerHeight);
    await tap('[data-action=add-customer]');
    ok('new-customer form opens on a tap', !!(await until(() => js(() => !!document.querySelector('#customerForm')), 3000)));
    ok('keyboard comes up for the name', await waitKeyboard());
    await sleep(600); await snap('keyboard-new-customer');
    await setVal('#customerForm [name=name]', 'ሙከራ ደንበኛ');
    ok('phone box takes a tap', await tapField('#customerForm [name=phone]'));
    await type('0911000000'); await sleep(300);
    ok('phone typed with the keyboard', (await js(() => document.querySelector('#customerForm [name=phone]').value)) === '0911000000',
      await js(() => document.querySelector('#customerForm [name=phone]').value));
    let v = await inView('#customerForm .btn-primary');
    ok('"ጨምር" (add) button not hidden by the keyboard', v.ok, JSON.stringify(v));
    const vh = await js(() => [innerHeight, Math.round(visualViewport.height)]);
    console.log(`  keyboard: page height ${h0} -> ${vh[0]}, visible ${vh[1]}`);
    await hideKeyboard();
    await tap('#customerForm .btn-primary');
    ok('customer saved, detail page shows the name', (await until(() => text('.cust-name'), 3000)) === 'ሙከራ ደንበኛ');

    await tap('[data-action=add-payment]'); // payment form: the amount box is focused first
    ok('keyboard comes up for the amount', await waitKeyboard());
    await sleep(600); await snap('keyboard-payment');
    v = await inView('#txnForm [name=amount]');
    ok('amount box not hidden by the keyboard', v.ok, JSON.stringify(v));
    v = await inView('#txnForm .btn-primary');
    ok('"ክፍያ መዝግብ" (save payment) button not hidden by the keyboard', v.ok, JSON.stringify(v));
    await hideKeyboard(); await tap('#txnForm [data-close]');
    ok('cancel closes the payment form', !(await js(() => !!document.querySelector('#txnForm'))));

    await tap('[data-action=add-credit]');
    ok('ዱቤ form opens on a tap', !!(await until(() => js(() => !!document.querySelector('#txnForm .item-row')), 3000)));
    ok('keyboard comes up for the item name', await waitKeyboard());
    await setVal('#txnForm .item-row [name=iitem]', 'ስኳር');
    ok('quantity box takes a tap', await tapField('#txnForm .item-row [name=iqty]'));
    await type('\b\b\b2');
    ok('price box takes a tap', await tapField('#txnForm .item-row [name=iprice]'));
    ok('keyboard comes up for the price', await waitKeyboard());
    await type('125'); await sleep(400); await snap('keyboard-debt');
    ok('price typed with the number keyboard, total = 250', /^250 ብር$/.test(await text('[data-total]')), await text('[data-total]'));
    v = await inView('#txnForm .btn-primary');
    ok('"ዱቤ መዝግብ" (save ዱቤ) button not hidden by the keyboard', v.ok, JSON.stringify(v));
    await hideKeyboard();
    await tap('#txnForm .btn-primary');
    await until(async () => /250 ብር/.test(await balance()), 3000);
    ok('ዱቤ saved: balance 250', /250 ብር/.test(await balance()), await balance());
    await snap('customer-250');

    // The balance message (ቀሪ ሂሳብ ላክ): text and the iPhone form of the SMS link.
    await tap('[data-action=send-balance]');
    const msg = await until(() => js(() => { const t = document.querySelector('.msg-preview'); const s = document.querySelector('[data-send=sms]');
      return t && { text: t.value, sms: s ? s.getAttribute('href') : '' }; }), 3000);
    ok('balance message lists the item and the balance', !!msg && /ስኳር 2 × 125/.test(msg.text) && /ቀሪ ዱቤ፦ 250 ብር/.test(msg.text), JSON.stringify(msg && msg.text));
    ok('SMS link uses the iPhone form (sms:NUMBER&body=)', !!msg && /^sms:0911000000&body=/.test(msg.sms), msg && msg.sms.slice(0, 30));
    await snap('send-sheet');
    await hideKeyboard(); await tap('.sheet [data-close]');
    ok('send sheet closes', !!(await until(() => js(() => !document.querySelector('.sheet-backdrop')), 2000)));

    // iOS swipe-from-the-left-edge = back: must return to the list, not leave the app.
    await native();
    const scr = await drv.getWindowRect().catch(() => ({ width: 402, height: 874 }));
    const hist0 = await js(() => [history.length, location.hash, JSON.stringify(history.state)]);
    const y = Math.round(scr.height / 2); let st;
    await native();
    await drv.action('pointer', { parameters: { pointerType: 'touch' } })
      .move({ x: 1, y }).down().pause(80).move({ x: 120, y, duration: 120 }).move({ x: Math.round(scr.width * 0.85), y, duration: 250 }).up().perform();
    await sleep(1500);
    if (!web || !(await js(() => 1).catch(() => null))) await attach().catch(() => {});
    st = await state().catch(() => ({}));
    const hist1 = await js(() => [history.length, location.hash, JSON.stringify(history.state)]).catch(() => null);
    console.log(`  history before ${JSON.stringify(hist0)} after ${JSON.stringify(hist1)}`);
    await snap('after-edge-swipe');
    let how = 'edge swipe';
    if (st.view !== 'home' && hist1 && hist1[2] === hist0[2]) {
      // Safari did not take the swipe as "back" at all (history unchanged): the Simulator's synthetic
      // touches often don't trigger iOS's edge gesture. Use Safari's own Back button instead: same navigation.
      console.log('  the simulator did not turn the edge swipe into Safari "back"; using Safari\'s Back button');
      await native();
      const [back] = await drv.$$('-ios predicate string:type == "XCUIElementTypeButton" AND (name ==[c] "BackButton" OR label ==[c] "Back" OR name ==[c] "Back")');
      if (back) { await back.click(); how = 'Safari Back button'; await sleep(1500); st = await state().catch(() => ({})); }
      else console.log('  no Safari Back button found');
    }
    ok(`Safari back (${how}): list shows, still in the app`, st.view === 'home' && st.customers === 1, JSON.stringify(st));
    if (st.view !== 'home') { await open(); }

    // ---------- 3. Close Safari completely and open it again: ledger still there ----------
    await sleep(1500);
    await close();
    await open();
    ok('after closing Safari: customer still on the list', /ሙከራ ደንበኛ/.test(await custText()));
    ok('after closing Safari: balance still 250', /250/.test(await custText()), await custText());

    // ---------- 4. No network: the server is gone, the app still opens and saves ----------
    // (A simulator has no airplane mode; with the site unreachable Safari can only use what the app cached.)
    await close();
    await serverDown();
    await open();
    await snap('offline-home');
    ok('offline: app opens with the ledger', /ሙከራ ደንበኛ/.test(await custText()));
    ok('offline: Amharic font still loaded', await js(() => document.fonts.check("16px 'Noto Sans Ethiopic'", 'ሱቅ') && [...document.fonts].some((f) => /Ethiopic/.test(f.family) && f.status === 'loaded')));
    await tap('.customer');
    await tap('[data-action=add-payment]');
    await waitKeyboard(); await type('50'); await hideKeyboard();
    await tap('#txnForm .btn-primary');
    await until(async () => /200 ብር/.test(await balance()), 3000);
    ok('offline: payment saved, balance 200', /200 ብር/.test(await balance()), await balance());

    // ---------- 5. A new release: one open of the app is enough to get it, data kept ----------
    const cur = await js(() => document.querySelector('meta[name=app-version]').content);
    const next = `${cur}n`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-'));
    fs.cpSync(SITE, dir, { recursive: true });
    for (const f of ['sw.js', 'index.html']) { const file = path.join(dir, f); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split(cur).join(next)); }
    root = dir;
    await sleep(1500);
    await close();
    await serverUp();
    await open();
    let shown = null;
    for (let i = 0; i < 60 && shown !== next; i++) {
      await sleep(500);
      shown = await js(() => document.querySelector('meta[name=app-version]').content).catch(() => null);
      if (shown === null) await attach().catch(() => {}); // the page reloaded itself: find it again
    }
    ok('one open: the new release shows up by itself', shown === next, `${cur} -> ${shown}`);
    await until(() => js(() => !!document.querySelector('.customer')), 10000);
    ok('after the update: ledger kept (balance 200)', /200/.test(await custText()), await custText());
    await snap('updated-home');

    // ---------- 6. Safari ended seconds after a save, while the app is still open ----------
    // (phone switched off, battery dies, iOS ends Safari for memory). The save must survive.
    await calibrate();
    for (const wait of [1000, 6000]) {
      await tap('.customer');
      await tap('[data-action=add-payment]'); await waitKeyboard(); await type('10'); await hideKeyboard();
      await tap('#txnForm .btn-primary');
      await sleep(300);
      const after = await balance();
      await sleep(wait);
      await close({ home: false });
      await open();
      await tap('.customer');
      const now = await until(() => balance(), 3000);
      ok(`Safari ended ${wait / 1000}s after saving: the payment is still there (${after})`, now === after, now);
      await tap('[data-action=back]').catch(() => {});
    }

    await collectErrors();
    ok('no errors in the page', errs.length === 0, JSON.stringify(errs.slice(0, 5)));
  } catch (e) {
    fails++; console.log('FAIL  test stopped:', e.message.split('\n')[0]);
    await snap('stopped');
    try { // what iOS had on screen: buttons, fields and web views with their frames
      await native(); const xml = await drv.getPageSource(); fs.writeFileSync(path.join(OUT, 'screen.xml'), xml);
      console.log([...xml.matchAll(/<XCUIElementType(Button|TextField|WebView|Keyboard|Alert|Sheet|Other) [^>]*?(?:name="([^"]*)")?[^>]*?x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)]
        .filter((m) => m[1] !== 'Other' || m[2]).slice(0, 50).map((m) => `    ${m[1]} "${(m[2] || '').slice(0, 30)}" ${m[3]},${m[4]} ${m[5]}x${m[6]}`).join('\n'));
    } catch {}
  } finally {
    await drv.deleteSession().catch(() => {});
    try { srv.server.closeAllConnections(); srv.server.close(); } catch {}
  }
  console.log(fails ? `${fails} IOS CHECK(S) FAILED` : 'IOS SMOKE TEST PASSED');
  process.exit(fails ? 1 : 0);
})();
