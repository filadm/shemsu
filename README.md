# Yesefer Suq (የሰፈር ሱቅ) — የሱቅ ረዳት

A simple, offline-first app for Ethiopian small shop owners (ሱቅ በደረቴ, ጉልት, ትንንሽ ሱቆች).

**Feature 1: ዱቤ tracking** — keep track of customers who buy on credit, what they owe, and the payments they make. No more paper notebooks that get lost.

## Features

- 📒 **ዱቤ መከታተያ** — record credit (ዱቤ) and payments (ክፍያ) per customer, with running balances and full history
- 🇪🇹 **Amharic UI** with dates shown in the **Ethiopian calendar** (ዓ.ም)
- 📴 **Works fully offline** — all data stays on the phone (localStorage); installable as a PWA
- 🔍 Search customers by name or phone; call a customer with one tap
- 💾 Backup / restore data as a JSON file
- 🪶 Zero dependencies, no build step, no server — a single HTML file

## Running it

Live at **https://sefersuq.com**. Changes go live only through a pull request; see [RELEASING.md](RELEASING.md).

```sh
npm run serve      # builds _site/ and serves it at http://localhost:8765/
npm test           # every test, same as CI
```

On a phone, open the URL in Chrome and choose **"Add to Home Screen"** to install it like a native app.

## Usage numbers

- Visits: Cloudflare Web Analytics (cookieless).
- Anonymous usage counts (customers / ዱቤ / payments added, app opens), sent at most once a day, never any
  names, phones or amounts; the shop owner can turn them off in ☰. Details and how to see totals: [worker/README.md](worker/README.md).

## Itemized ዱቤ and receipts

- Every ዱቤ is a list of items (item, quantity, unit price); the total is calculated from the list.
- Quick-pick common items; the app remembers the last price used for each item.
- "Save & send" opens SMS or Telegram with a short Amharic receipt (items, total, remaining balance).

## Data model

Everything lives in `localStorage` under the key `shemsu-data-v1`:

```json
{
  "customers":   [{ "id", "name", "phone", "createdAt" }],
  "transactions":[{ "id", "customerId", "type": "credit|payment", "amount", "note", "date" }]
}
```

Balances are computed from the transaction log (credits − payments), so the history is always the source of truth.

## Roadmap

- 📦 እቃ — simple inventory tracking
- 📊 ሽያጭ — daily sales log
- ⏰ Payment reminders (SMS link)
- 🌐 English/Afaan Oromoo/ትግርኛ language toggle
