# Sample app: a LINE bot that answers menu and FAQ questions and records reservations in a spreadsheet

[![日本語](https://img.shields.io/badge/%E6%97%A5%E6%9C%AC%E8%AA%9E-57606a?style=for-the-badge)](./README.md) [![English](https://img.shields.io/badge/English-0969da?style=for-the-badge)](./README.en.md)

## What it is

A bot for a shop's LINE Official Account (LINE is the main messaging app in Japan). It **answers menu and FAQ questions automatically**, and **takes reservations with buttons (date → time → party size) and records them in a spreadsheet** (Google Apps Script + LINE Messaging API).
It is a sample for small shops that answer the same questions on LINE every day, built for a fictional cafe, "カフェ〇〇（架空）". The menu and FAQ live in a spreadsheet, so the shop can edit them without touching code.

Every answer is a **reply message (Reply API)**, so it uses none of the free plan's message quota.

| Instant FAQ answers, hand-off for the rest | Booking with buttons (date → time → party size → confirm) |
|---|---|
| <img src="docs/screenshots/1-faq.png" width="360" alt="Chat: parking question answered instantly, private-booking request handed to staff"> | <img src="docs/screenshots/2-reservation.png" width="360" alt="Chat: date, time and party size chosen with buttons, reservation number returned"> |

"予約" (reservations) sheet with no name or LINE ID, and "要対応" (needs follow-up) sheet with the phone number masked as `***`:

<img src="docs/screenshots/3-sheet.png" width="560" alt="Reservation sheet with number, date, time and party size"><br>
<img src="docs/screenshots/4-handoff.png" width="360" alt="Follow-up sheet with the phone number masked">

## Who it is for

- Shops that answer the same questions (hours, parking, payment) on LINE every day
- Shops that take reservations by phone or on paper and want them in a spreadsheet

## What it does

1. **Menu**: send "メニュー" (menu) or tap it in the bottom menu to get the "メニュー" sheet grouped by category
2. **FAQ**: finds an answer in the "FAQ" sheet by keyword from free text like "do you have parking?". Full-width/half-width and upper/lower case do not matter
3. **Reservations**: the customer taps a date (up to 7 days ahead, closed days excluded) → a time (full slots and slots within 30 minutes are hidden) → party size (1-4) → confirm, and the reservation is recorded with a number in the "予約" (reservations) sheet
4. **Questions it cannot answer**: replies "staff will get back to you" and records the message in the "要対応" (needs follow-up) sheet, with phone numbers and email addresses masked as `***`
5. **Bottom menu (rich menu)**: three buttons, menu / reserve / FAQ (image in `assets/richmenu.png`)

Closed days, reservation times, groups per slot, and how many days ahead are set in the "設定" (settings) sheet.

## What it does not do

- **No push messages** (messages the shop sends first). They count against the free quota.
- **No names, phone numbers, or LINE user IDs are stored in the sheets.** A reservation holds only date, time, and party size.
- Changes and cancellations are handled by staff, not automatically (the FAQ explains how).
- No AI answers. Allergy questions or confirming a booking must not get answers other than the ones the shop wrote (the AI sample is [01](https://github.com/hrn-dev-work/portfolio-ai-mail-triage-gas)).
- **All data is fictional.** The shop name, menu, prices, and FAQ do not exist.

## How it works

```mermaid
flowchart LR
    U[Customer's LINE] -->|message or button| L[LINE platform]
    L -->|Webhook| G[Apps Script<br>web app doPost]
    S[Settings, menu, FAQ sheets] --> G
    G -->|reservation in progress, 30 min| C[Cache]
    G -->|record reservation| R[Reservations sheet]
    G -->|unanswered, masked| Q[Needs follow-up sheet]
    G -->|Reply API| L
    L --> U
```

## Cost (checked on LY Corporation's official page, December 2026)

| Plan | Monthly (excl. tax) | Free messages |
|---|---|---|
| Communication plan | 0 yen | 200 |
| Light plan | 5,000 yen | 5,000 |
| Standard plan | 15,000 yen | 30,000 (pay per message above that) |

**Reply messages (Reply API) do not count toward the quota.** This bot only replies, so it runs on the free Communication plan. Broadcasts and push messages do count. Apps Script stays within its free limits. See [LINE Official Account plans](https://www.lycbiz.com/jp/service/line-official-account/plan/) for current prices.

## Safety measures

| Measure | Why |
|---|---|
| The channel access token lives in the script property `LINE_CHANNEL_ACCESS_TOKEN` | No token in code, sheets, or GitHub |
| The web app URL is never shown (not in the README or screenshots) | Only someone with the URL can send webhooks |
| The target bot (`destination`) is checked when the script property `LINE_BOT_USER_ID` is set | Requests for another bot are ignored |
| A reservation holds only date, time, and party size; the user ID is hashed and kept in the cache for 30 minutes | No personal data in the sheets |
| Unanswerable messages get "staff will get back to you" and go to the follow-up sheet (masked) | Anything the bot cannot answer reliably reaches a person |
| Date, time, and party size from buttons are validated again on receipt | Tampered values (a closed day, too many people) cannot book |
| The reservation sheet is re-read under a lock just before writing | Two customers tapping at once cannot exceed a slot's limit |
| A repeated event (`webhookEventId`) is ignored | LINE redelivery never doubles a reply or a booking |
| Errors still return "OK" to LINE and go only to the log (never the token) | Avoids endless redelivery |

**An honest note**: an Apps Script web app cannot read request headers, so it **cannot verify the signature (`x-line-signature`)** that LINE recommends. This sample relies on a secret URL and the destination check instead. For long-term use in a shop, I would propose putting Cloud Run or Cloud Functions in front, where the signature can be verified.

## Tests

[![test](https://github.com/hrn-dev-work/portfolio-line-bot-gas/actions/workflows/test.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-line-bot-gas/actions/workflows/test.yml) [![secret-audit](https://github.com/hrn-dev-work/portfolio-line-bot-gas/actions/workflows/secret-audit.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-line-bot-gas/actions/workflows/secret-audit.yml)

```bash
npm test
```

45 Node.js tests cover the parts that do not touch sheets, LINE, or the cache (`src/Logic.gs`). Nothing is sent to LINE; incoming events are made-up samples in `sample/events.json`. The clock is fixed at Sunday, December 20, 2026, 10:00.

- Menu: grouped by category, full-width "ＭＥＮＵ", empty menu
- FAQ: keyword search, letter case, two matches, "I want to change my reservation" does not start a booking, hand-off with masking when nothing matches
- Slots: closed days, exactly 30 minutes ahead on the same day (boundary), a day with no slots left, a slot at its limit (3 groups) and one below, cancelled bookings not counted, no slots at all
- Flow: date → time → size → confirm → number, quitting midway, stale buttons, a slot filling up during confirmation
- Duplicates and tampering: "reserve" tapped twice, the same event delivered twice, a closed day or 9 people sent in
- LINE limits: 20-character labels, 13 buttons, no push API in the code
- Reservation rows contain no name or user ID

## How to run

**LINE setup**

1. Create a free [LINE Official Account](https://entry.line.biz/start/jp/) (with a test LINE account; use a fictional shop name)
2. In [LINE Official Account Manager](https://manager.line.biz/), "Settings" → "Messaging API", enable the Messaging API
3. In "Settings" → "Response settings", turn **auto-reply messages off** (otherwise replies appear twice). Webhook can be turned on only after the URL is saved (step 10)
4. In the [LINE Developers console](https://developers.line.biz/console/), open the channel and issue a **long-lived channel access token** under "Messaging API"

**Google setup**

5. Create a new Google Sheet and open "Extensions" → "Apps Script"
6. Paste `src/Logic.gs`, `src/Main.gs`, and `src/SampleData.gs` as files with the same names, and replace `appsscript.json` (turn on "Show appsscript.json manifest file in editor" in Project Settings)
7. Reload the sheet, then menu "LINEボット" → "① シートを作る" (create sheets; authorization is requested the first time)
8. In Apps Script "Project Settings" → "Script properties", add the token from step 4 as `LINE_CHANNEL_ACCESS_TOKEN`. Never put the token in chat or code

**Deploy and connect the webhook**

9. "Deploy" → "New deployment" → type "Web app", execute as "Me", access "Anyone". Copy the web app URL
10. In LINE Official Account Manager, "Settings" → "Messaging API" → "Webhook URL", paste it and save, then turn **Webhook on** in "Response settings" (LINE Developers "Messaging API" tab works too)
11. Add the account as a friend on your phone and send "メニュー", "駐車場ありますか", and "予約"

**Bottom menu (rich menu)**

12. In LINE Official Account Manager, "Rich menus" → "Create" → choose the three-column (compact) template and upload `assets/richmenu.png`
13. Set actions A, B, C to "Text" with `メニュー`, `予約`, and `よくある質問`, then save

**After changing the code**

- "Deploy" → "Manage deployments" → pencil icon → version "New version" → "Deploy". The URL stays the same, so the webhook setting does not change ("New deployment" creates a new URL)

**Tests**

```bash
npm ci
npm test
npm run lint
npm run format:check
```

**Developing with clasp**

```bash
npm install -g @google/clasp
clasp login
cp .clasp.json.example .clasp.json   # set scriptId
clasp push
```

## Limits and notes (as of December 2026)

- One reply holds up to 5 message bubbles, up to 13 quick-reply buttons, and labels up to 20 characters. The code stays within these.
- A reservation in progress expires after 30 minutes; after that, the customer starts again from the date.
- Publishing the QR code lets strangers message the account. Use fictional details for test bookings.

## Tech

Google Apps Script (V8; web app, SpreadsheetApp, UrlFetchApp, PropertiesService, CacheService, LockService) / LINE Messaging API (Reply API, quick replies, postbacks) / clasp / Node.js 22 (tests) / Prettier 3, ESLint 10 / GitHub Actions

## Main files

| File | Role |
|---|---|
| `src/Logic.gs` | Reply building, FAQ search, slots and reservation flow (tested) |
| `src/Main.gs` | Webhook entry point, replies to LINE, sheets and cache |
| `src/SampleData.gs` | Fictional menu and FAQ |
| `assets/richmenu.png` | Bottom menu image (2500×843) |
| `sample/events.json` | Made-up LINE webhook events for tests |
| `test/run.js` | Tests |

Agent notes are English only (`CONTEXT.md`, `docs/agents/`).

---

All data is fictional. Author: HRN (portfolio sample)
