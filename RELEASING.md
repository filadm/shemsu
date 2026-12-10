# How changes reach the shop (release process)

A real shop owner uses https://sefersuq.com every day, so nothing goes live without passing tests
and being looked at first. Everything below is automatic except the one deliberate step: **merging**.

## The path of a change

1. **Branch + pull request.** Every change is made on a branch and opened as a pull request.
   Nobody pushes straight to `main` (GitHub blocks it until the tests pass).
2. **Tests run automatically** on the pull request (GitHub Actions, "Tests"):
   - the full app test on a Pixel 7 screen (customers, ዱቤ, payments, send, backup/restore, offline, install check),
   - real finger-touch swipes and the phone back button on Pixel 7 and iPhone 14,
   - an **upgrade test**: a phone running the version that is live now, with shop data in it, receives the
     new version. The data must be untouched, the new version must take over, and it must work offline.
3. **Staging preview.** Each branch is also published on its own test address on Cloudflare Pages
   (`https://<branch>.sefersuq.pages.dev`, link shown on the pull request). It has a red **STAGING** pill
   in the corner, keeps its own separate data, and never sends usage counts. Try it on a phone.
4. **Promote = merge.** When the tests are green and the preview looks right, press **Merge** on the pull
   request. The "Release" workflow runs the tests once more, publishes to sefersuq.com, checks the live
   site really serves the new version, and tags it `release-<date>-<id>`.
5. **Phones update by themselves.** Each release has its own version id (shown at the bottom of the ☰ menu).
   The app updates in the background the next time it is opened, and shows the new version the time after.
   Shop data lives in the phone's storage, which updates never touch.

## Rolling back (if a release is bad)

GitHub → **Actions** → **Release** → **Run workflow** → type the previous release tag
(see the repo's **Tags** list, e.g. `release-2026-12-04-1830-ab12cd3`) → **Run workflow**.
Within a few minutes sefersuq.com serves that older version again, under a new cache name so phones
switch back too. Then fix the problem in a new pull request.

## Running the tests on a computer

```sh
npm install && npx playwright install chromium
sh tests/run-all.sh          # same as CI
npm run serve                # app at http://localhost:8765/
```

## Rules for anyone (or any Claude) changing the app

- Never edit the cache name in `sw.js` by hand: `scripts/build.sh` stamps the version on every release.
- Never change the storage keys (`shemsu-data-v1`, `shemsu-meta-v1`) or remove fields from saved data
  without a migration and an upgrade test for it.
- Only files listed in `scripts/build.sh` are published. Add new app files there.
- Never load external CSS/fonts/JS that the page waits for (the app must open instantly offline).
- Security: `index.html` has a Content-Security-Policy. Keep exactly **one** inline `<script>`
  (`scripts/build.sh` stamps its hash into the policy) and no inline `onclick=` style handlers.
  A new outside address the page loads from or sends to must be added to that policy.
- Always put saved text through `esc()` when building HTML, and keep `isValidBackup()` in step with
  any new saved field (a restored file is untrusted).
