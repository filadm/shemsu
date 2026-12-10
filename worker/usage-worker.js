// Yesefer Suq: anonymous usage counts collector (Cloudflare Worker + D1).
// Receives at most one tiny report per phone per day: {"v":"<app version>","c":{"debt":3,...}}
// Stores only daily totals per event name. Never stores IPs, names, phones, amounts or any ID.
const ORIGIN = 'https://sefersuq.com';
const EVENTS = new Set(['open_web', 'open_app', 'cust', 'debt', 'pay', 'send', 'backup', 'restore']);

export default {
  async fetch(request, env) {
    const cors = { 'Access-Control-Allow-Origin': ORIGIN, 'Vary': 'Origin' };
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Max-Age': '86400' } });
    }
    if (url.pathname !== '/v1/usage' || request.method !== 'POST') return new Response('not found', { status: 404 });
    if (request.headers.get('Origin') !== ORIGIN) return new Response('forbidden', { status: 403 });
    const text = await request.text();
    if (text.length > 1024) return new Response('too large', { status: 413, headers: cors });
    let body;
    try { body = JSON.parse(text); } catch { return new Response('bad request', { status: 400, headers: cors }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return new Response('bad request', { status: 400, headers: cors });
    const c = body.c && typeof body.c === 'object' && !Array.isArray(body.c) ? body.c : {};
    const day = new Date().toISOString().slice(0, 10);
    const rows = [['reports', 1]]; // one report = one active phone that day
    // Only real release ids (7 hex characters), so junk reports can't fill the table with made-up rows.
    const v = typeof body.v === 'string' && /^[0-9a-f]{7}$/.test(body.v) ? body.v : '';
    if (v) rows.push(['version_' + v, 1]);
    for (const [event, n] of Object.entries(c)) {
      if (EVENTS.has(event) && Number.isInteger(n) && n > 0 && n <= 1000) rows.push([event, n]);
    }
    const add = env.DB.prepare('INSERT INTO daily (day, event, n) VALUES (?1, ?2, ?3) ON CONFLICT (day, event) DO UPDATE SET n = n + excluded.n');
    await env.DB.batch(rows.map(([event, n]) => add.bind(day, event, n)));
    return new Response(null, { status: 204, headers: cors });
  },
};
