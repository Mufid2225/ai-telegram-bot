# Summary Status Implementation Plan

> **For agentic workers:** Execute inline in this session using the project instructions and the approved design. No commits without explicit user approval.

**Goal:** Add `/summarystatus` with an editable inline summary of confirmed Routine and 9Router activity for today, the next 7 days, or the next 30 days.

**Architecture:** Keep date-range calculation and text formatting in a focused service. Add a focused handler that reads both existing SQLite-backed stores and edits one private message when the user selects a range. Extend store list limits with validated optional arguments, leaving current callers and pollers unchanged.

**Tech Stack:** Node.js 22 ESM, Telegraf, existing SQLite stores, `node:test`.

## Global Constraints

- Only `ALLOWED_USER_ID` in a private chat can view the summary.
- All ranges are calendar-day ranges in `Asia/Jakarta`; 7 days includes today plus six days, 30 days includes today plus 29 days.
- Only confirmed stored schedules/publications are included; draft pending actions are excluded.
- Telegram output is plain, compact, grouped by date, and explicitly indicates omitted items if bounded.
- `unknown` send outcomes are never presented as success and are never retried by this feature.
- Do not read or print `.env` or `.env.local`; do not commit or push.
- Run `npm test` and `node --check` after code changes.

---

## File map

- Create `src/services/summary-status.js`: WIB range math, display labels, merged activity formatting, and safe output truncation.
- Create `src/handlers/summary-status.js`: authorized `/summarystatus` command and inline range/refresh callbacks.
- Modify `src/services/routine.js`: accept a bounded optional list limit while preserving existing default behavior.
- Modify `src/services/router-publication.js`: accept a bounded optional list limit while preserving existing default behavior.
- Modify `src/handlers/menu.js`: register `/summarystatus` in `BOT_COMMANDS`.
- Modify `src/index.js`: register the handler with the existing stores.
- Create `test/summary-status.test.js`: pure range, formatting, status, and output-size coverage.
- Create `test/summary-status-handler.test.js`: auth, initial command, and callback behavior.
- Modify `test/routine-flow.test.js` or a focused new test: verify the routine list limit is bounded and defaults remain compatible.
- Modify `test/router-publication.test.js` or a focused new test: verify the publication list limit is bounded and defaults remain compatible.

## Task 1: Add summary range and formatting service

**Files:**
- Create: `src/services/summary-status.js`
- Create: `test/summary-status.test.js`

**Interfaces:**
- `summaryRange(key, now = new Date())` returns `{ key, start, end }` with ISO bounds for `today`, `7d`, or `30d`; invalid keys throw.
- `formatSummaryStatus({ key, now, routineRows, routineEvents, routerRows, sourceErrors = [] })` returns `{ text, omittedCount }`. `routineEvents` is a map from routine ID to event rows. Unknown status labels stay explicit.

- [x] Write tests for WIB midnight boundaries, day counts, ordering, all status mappings, empty periods, cancelled routines, partial source failures, and output truncation.
- [x] Run `node --test test/summary-status.test.js` and confirm expected failures before implementation.
- [x] Implement UTC-boundary calculation from WIB calendar dates. Include the start instant and exclude the end instant.
- [x] Merge routine events and 9Router publications by due time, group by WIB date, and produce compact plain text with status words.
- [x] If output exceeds 3,500 characters, include whole date groups only and report how many activities were omitted.
- [x] Run `node --test test/summary-status.test.js` and confirm it passes.

## Task 2: Add bounded range reads to existing stores

**Files:**
- Modify: `src/services/routine.js`
- Modify: `src/services/router-publication.js`
- Create: `test/summary-status-stores.test.js`

**Interfaces:**
- `routineStore.list(userId, range = null, limit = 20)` keeps its current default; a provided integer limit is clamped to 1–100.
- `publicationStore.list(userId, range = null, limit = 20)` keeps its current default; a provided integer limit is clamped to 1–100.

- [x] Write tests for default limit compatibility, custom limit, clamping, and date range SQL parameter behavior using in-memory DB fixtures.
- [x] Run `node --test test/summary-status-stores.test.js` and confirm expected failures before implementation.
- [x] Add optional limit arguments, validate/clamp them before SQL use, and keep query filters and ordering unchanged.
- [x] Run `node --test test/summary-status-stores.test.js test/routine-flow.test.js test/router-publication.test.js` and confirm they pass.

## Task 3: Add `/summarystatus` command and inline range buttons

**Files:**
- Create: `src/handlers/summary-status.js`
- Modify: `src/handlers/menu.js`
- Modify: `src/index.js`
- Create: `test/summary-status-handler.test.js`

**Interfaces:**
- `registerSummaryStatusHandlers(bot, { allowedUserId, routineStore, publicationStore })` registers the command and action callback.
- Callback data is `summary:today`, `summary:7d`, `summary:30d`, or `summary:refresh:<key>`; refresh recomputes the existing period.

- [x] Write handler tests for authorized private command, denied user/group, default today view, range button edits, refresh, and partial source error display.
- [x] Run `node --test test/summary-status-handler.test.js` and confirm expected failures before implementation.
- [x] Implement one message with buttons `📌 Hari Ini`, `🗓 7 Hari`, `🗓 30 Hari`, `🔄 Refresh`, and `✖️ Tutup`; range/refresh callbacks update the same message, and close removes the keyboard.
- [x] Add `/summarystatus` to `BOT_COMMANDS` and register handler in `src/index.js` using the existing store instances.
- [x] Run focused handler tests.

## Task 4: Verify the complete change

- [x] Run `npm test` and confirm all tests pass.
- [x] Run `node --check` for each changed JavaScript file.
- [x] Review `git diff --check` and inspect the changed files for accidental unrelated edits or personal data.
- [x] Do not commit or push.

## Self-review

Every approved design area maps to a task: command and access (Task 3), WIB periods (Task 1), SQLite-backed Routine and 9Router data (Tasks 1–2), statuses and cancellation (Task 1), buttons and refresh (Task 3), empty/error/partial results and Telegram length (Task 1), and offline verification (Tasks 1–4). The list method signatures are consistent across the store and handler tasks. Drafts are not queried because both stores contain only confirmed schedules.


## Execution result

- Focused tests passed.
- Full `npm test`: 325 passed, 0 failed.
- `node --check` passed for every changed JavaScript file.
- No commit or push performed.
