# Stack

| Layer | Choice |
|-------|--------|
| Runtime | Google Apps Script (V8), container-bound to a spreadsheet, deployed as a web app (execute as me, anyone) |
| Services | SpreadsheetApp (opened by `SPREADSHEET_ID` property), UrlFetchApp, PropertiesService (`LINE_CHANNEL_ACCESS_TOKEN`, optional `LINE_BOT_USER_ID`), CacheService (state, event IDs), LockService |
| LINE | Messaging API Reply API, quick replies (message and postback actions), rich menu made in LINE Official Account Manager |
| Deploy | clasp, `rootDir: src` (`.clasp.json` local only). Redeploy by editing the existing deployment to keep the URL |
| Tests | Node.js, `test/run.js` loads `src/SampleData.gs` and `src/Logic.gs` with `vm`; fixtures in `sample/` (no network). Clock fixed at 2026-12-20 10:00 JST |
| CI | GitHub Actions: `test.yml` (npm ci, lint, format:check, test), `secret-audit.yml` |

## Formatting and lint

Prettier (`.prettierrc.json`) and ESLint `@eslint/js` recommended (`eslint.config.js`). Test names follow "〜のとき、〜になる", one behavior per test, expected values hard-coded.

## Commands

```bash
npm test
npm run lint
npm run format:check
```
