# Activity History Implementation Plan

> **For agentic workers:** Execute inline in this session under the approved design. Do not commit or push without explicit user approval.

**Goal:** Add private `/riwayat` with a safe, paginated timeline for Voucher, Routine, and 9Router, including honest legacy snapshots and accurate events from now on.

**Architecture:** Add an append-only SQLite activity table and a store for validated insert/query/backfill operations. Existing local status transitions record activity; external sends record `sending` before the request and `sent`/`failed`/`unknown` afterward. A focused handler renders filters and pagination in one editable Telegram message.

**Tech Stack:** Node.js 22 ESM, Telegraf, better-sqlite3 wrapper, `node:test`.

## Global Constraints

- Private chat and `ALLOWED_USER_ID` only.
- Date ranges are WIB calendar days; default is today plus six preceding days.
- Never store or display full voucher codes, buyer, internal notes, tokens, channel IDs, captions, or raw payloads.
- Backfill reads local SQLite only, is idempotent, and labels legacy timestamps as draft/schedule creation time.
- Unknown delivery results remain unknown; no retries from `/riwayat`.
- User workspace has other changes; preserve them. Do not commit or push.
- Run `npm test`, `node --check`, and `git diff --check` after implementation.

---

## File map

- Modify `src/database.js`: create `activity_history` plus indexes/uniqueness for legacy source keys.
- Create `src/services/activity-history.js`: safe summary construction, event insert, history filters, WIB period boundaries, pagination, and idempotent legacy backfill.
- Modify `src/services/pending.js`, `src/handlers/actions.js`, `src/handlers/money.js`, `src/handlers/voucher-channel.js`, `src/handlers/voucher-inventory.js`: log voucher save/cancel/post and inventory publication outcomes.
- Modify `src/services/routine.js`, `src/handlers/routine.js`: log schedule create/cancel, send start, event result, and recovered uncertain results.
- Modify `src/services/router-publication.js`, `src/handlers/router-publication.js`: log schedule create/cancel, send start, report result, and recovered uncertain results.
- Create `src/handlers/activity-history.js`: `/riwayat`, period/category filters, 10-item pages, refresh, close.
- Modify `src/handlers/menu.js`, `src/index.js`: register slash command, store, legacy backfill, and dependencies before pollers start.
- Create `test/activity-history.test.js`, `test/activity-history-handler.test.js`, and add focused regression cases to `test/routine-flow.test.js`, `test/router-publication.test.js`, `test/voucher-channel.test.js`, and `test/voucher-inventory.test.js`.

## Task 1: Add SQLite schema, activity store, and legacy backfill

**Interfaces:**
- `createActivityHistoryStore(pool)` returns `record(event)`, `list({ userId, start, end, category, limit, offset })`, and `backfillLegacy()`.
- `record` accepts only category `voucher|routine|9router`, safe action/status values, ISO timestamp, optional safe label, `source`, `sourceId`, `legacy` boolean, and `timeBasis` (`event|draft|schedule`). It strips control characters and caps labels at 120 characters.
- `list` scopes by user, filters category and `[start,end)`, sorts newest first by `(occurred_at DESC, id DESC)`, clamps page size to ten, and returns rows plus total count.

- [ ] Write tests for safe field validation/redaction, user scoping, filters, page ordering, page bounds, and concurrent duplicate legacy backfill.
- [ ] Write backfill fixtures for confirmed/cancelled/unknown voucher drafts, Routine event statuses, and 9Router statuses. Confirm voucher legacy rows never claim a channel post succeeded when old DB data cannot prove it.
- [ ] Run `node --test test/activity-history.test.js` and verify expected failures before production code.
- [ ] Add the SQLite table with unique `(source, source_id, category, action, legacy)` legacy identity and query index `(user_id, occurred_at DESC, id DESC)`.
- [ ] Implement safe insert/list and idempotent backfill from pending_actions/routines/routine_events/router_publications without external reads.
- [ ] Run the focused test file and confirm it passes.

## Task 2: Record new voucher, Routine, and 9Router events

**Interfaces:**
- History events include only a safe label, category, action, status, event time, and local source reference.
- For each scheduled send: insert `sending`, then insert exactly one result `sent`, `failed|skipped`, or `unknown` as the source state transitions.
- For local state changes, write the status update and corresponding event within one SQLite transaction where both are local.

- [ ] Add failing tests that assert history rows for voucher save-only, save-and-channel, rejected post, uncertain post, cancel, and inventory publish outcomes.
- [ ] Add failing tests for routine schedule create/cancel and event sent/skipped/unknown; 9Router create/cancel and sent/failed/skipped/unknown.
- [ ] Run focused tests and verify they fail because no event rows are recorded.
- [ ] Wire event recording to existing confirmed transitions and poller send outcomes; never record `sent` before the Telegram request succeeds.
- [ ] Keep voucher labels limited to validated product/denomination; exclude code, buyer, and note.
- [ ] Update restart recovery to record `unknown` for interrupted sends without duplicating a previously recorded result.
- [ ] Run voucher, routine, and router test files plus activity store tests.

## Task 3: Add `/riwayat` UI

**Interfaces:**
- `registerActivityHistoryHandlers(bot, { allowedUserId, historyStore, now })` registers `/riwayat` and callback actions.
- Period keys: `today`, `7d`, `30d`; category keys: `all`, `voucher`, `routine`, `9router`; page is a non-negative integer encoded in short callback data.
- Each page contains at most ten rows; category and period changes reset page to zero. `Refresh` retains current period/category/page, `Tutup` removes the keyboard.

- [ ] Write tests for authorized private access, denial on callbacks, past-looking WIB ranges, category filters, pagination buttons, empty states, legacy labels, and close behavior.
- [ ] Run the focused handler tests and confirm expected failures.
- [ ] Implement one-message format grouped by WIB date, latest first, with clear status labels and compact safe legacy display.
- [ ] Add `‹ Lebih baru` / `Lebih lama ›` only when pages exist; include period/category/refresh/close controls and keep all `callback_data` under 64 bytes.
- [ ] Add `/riwayat` to Telegram commands and guide; wire the handler.
- [ ] Run handler, command registration, and activity store tests.

## Task 4: Startup and full verification

- [ ] Construct the history store from the existing pool and run idempotent local legacy backfill after schema initialization, before pollers start.
- [ ] Ensure backfill failure is surfaced as a category warning in `/riwayat`; it must not prevent the bot from starting.
- [ ] Run `npm test`; require all tests to pass.
- [ ] Run `node --check` on every changed JavaScript file and `git diff --check`.
- [ ] Review changed content for private data and unrelated modifications. Do not commit or push.

## Self-review

Coverage maps to the approved design: append-only events and atomic local transitions (Tasks 1–2), voucher/Routine/9Router outcomes and uncertain sends (Task 2), honest legacy timestamps and idempotent backfill (Task 1 and Task 4), privacy-safe labels (Tasks 1–3), private access, WIB filters, pagination, refresh/close, and partial backfill errors (Tasks 3–4). New event results are recorded in addition to current source statuses; the UI does not trigger external side effects.
