# Usage counts collector (Cloudflare)

What the app sends (at most once a day, only from https://sefersuq.com, unless turned off). The ☰ on/off setting is hidden for now (`SHOW_USAGE_SETTING = false` in index.html, set true to bring it back); a phone that already chose "off" stays off.

```json
{"v":"ab12cd3","c":{"open_app":4,"cust":1,"debt":7,"pay":3,"send":2,"backup":1}}
```

Counted events: `open_web` / `open_app` (app opened in a browser tab / as installed app), `cust` (customer added),
`debt` (ዱቤ recorded), `pay` (payment recorded), `send` (SMS/Telegram message opened), `backup`, `restore`.
Never names, phone numbers, items, amounts or any ID. The Worker keeps only daily totals per event,
plus `reports` (= how many phones reported that day) and `version_<id>` (= how many phones run each release).

## Where it runs (set up 2026-12-04 in the Cloudflare dashboard)

- Worker **sefersuq-usage** at `https://api.sefersuq.com/v1/usage` (code: `usage-worker.js`; Workers Logs turned off so no request details are kept).
- D1 database **sefersuq-usage**, bound to the Worker as `DB` (tables: `schema.sql`).
- Cloudflare Web Analytics site for sefersuq.com (cookieless page views; manual JS snippet, loaded by the app only on sefersuq.com).

To change the Worker: Cloudflare → Workers & Pages → sefersuq-usage → Edit code, paste `usage-worker.js`, Deploy.

## Seeing the numbers

- **Usage counts:** Cloudflare → Storage & databases → D1 → sefersuq-usage → Console, run
  `SELECT * FROM totals;` (all time, last 7 days, today per event) or
  `SELECT * FROM daily ORDER BY day DESC, event;` for day by day.
- **Visits / page views:** Cloudflare → Analytics → Web analytics → sefersuq.com.
