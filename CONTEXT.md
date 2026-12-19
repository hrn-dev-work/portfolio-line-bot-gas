# portfolio-line-bot-gas

Portfolio sample: a LINE Official Account bot on Google Apps Script. Answers menu and FAQ from sheets, takes reservations with quick-reply buttons and records them in a sheet. Reply API only.

Detailed human docs live in `README.md` (ja) and `README.en.md` (en). This file is the domain glossary and implementation traps for agents. Read it plus `docs/agents/` before non-trivial work.

---

## Domain Language

**Reservation (予約)**:
Date, time slot, party size, status. Number `R-yyyymmdd-NNN` (per reservation date). No name, phone, or LINE user ID.

**Slot (枠)**:
A time in the `予約の時間` setting on an open day. Full when non-cancelled reservations reach `1枠の上限（組）`. Same-day slots need 30 minutes lead time.

**State (予約の途中の状態)**:
`{step: 'date'|'time'|'people'|'confirm', ...}` in CacheService for 30 minutes, keyed by SHA-256 of the user ID.

**Needs follow-up (要対応)**:
Messages no FAQ matched. Stored masked (phone/email → `***`), without user ID.

## System Architecture & Constraints

See [docs/agents/stack.md](docs/agents/stack.md).

## Implementation traps

- Use only `message/reply`. Never add push/multicast/broadcast/narrowcast (they consume the paid quota). A test greps `src/Main.gs`.
- `doPost` must always return 200 text, even on errors, or LINE redelivers.
- Apps Script web apps cannot read request headers, so `x-line-signature` cannot be verified. Do not pretend it is verified; keep the destination check and the secret URL, and document the limit.
- Re-validate every postback value (date, time, people) against current availability; buttons can be replayed or forged.
- Re-read the reservation sheet under `LockService` before appending (two users on the last slot).
- Dedupe by `webhookEventId` in CacheService.
- LINE limits: 5 messages per reply, 13 quick-reply items, 20-character labels, 5000-character text.
- Commands (メニュー, 予約, よくある質問, やめる) match the whole normalized text only, so "予約を変更したい" reaches the FAQ instead of starting a booking.
- All data is fictional.
