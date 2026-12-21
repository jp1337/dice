# Month draw implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A room can draw months (teams of two, with or without December, respecting blocked months) instead of a gift order.

**Architecture:** One pure function `assignMonths` in `src/shared/game/months.ts`. The server runs it, because blocks are private: the room view carries the finished assignment and per-month block counts, never who blocked what. Blocks live in `room_members.blocked_months`; three new room settings.

**Tech Stack:** TypeScript, zod 4, Fastify + `@fastify/websocket`, Drizzle (PostgreSQL 19), React 19, Vitest.

**Spec:** [docs-tech/specs/2026-12-21-month-draw-design.md](../specs/2026-12-21-month-draw-design.md)

## Global Constraints

- UI text German, code/comments/docs English, no real names in the repository (denylist hook).
- Months are numbers 1–12 (1 = January) everywhere; German names only in the web layer.
- `maxBlockedMonths` 0–3, default 3. `includeDecember` default `true`. `draw` default `"gifts"`.
- Gift mode must behave exactly as today; every existing test stays green.
- Blocks never leave the server with a name attached: no event, no per-member field for others.

## Review Focus

- A host lowers `maxBlockedMonths` or switches December off after people blocked: stored blocks are trimmed in the same commit, counts and draw follow (Task 2 test).
- Rooms created before this change (settings without the new keys) load and play as gift rooms (Task 2 test).
- Everyone blocks the same month: the draw still completes and marks the overridden month (Task 1 test).
- A late player added during the game has no blocks: the draw treats them as free (Task 1 covers empty blocks).
- Two hosts switching the mode at once: the six text swap only happens when the text is still the other default (Task 3 test of the pure helper).

---

### Task 1: `assignMonths`

**Files:**
- Modify: `src/shared/constants.ts` (add `MAX_BLOCKED_MONTHS = 3`, `MONTH_NAMES`: German, index 0 = Januar)
- Create: `src/shared/game/months.ts`
- Test: `test/game/months.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type MonthTeam = { members: string[]; months: number[] };          // months ascending, 1–12
  export type MonthDraw = { teams: MonthTeam[]; overridden: number[] };      // overridden: months given against a block
  export const drawnMonths = (includeDecember: boolean): number[];           // [1..12] or [1..11]
  export function assignMonths(order: readonly string[], blocks: ReadonlyMap<string, readonly number[]>, includeDecember: boolean): MonthDraw;
  ```

Algorithm (spec "Rules", "Blocked months"):
- `M = drawnMonths(...)`, `N = order.length`; `N = 0` → `{ teams: [], overridden: [] }`.
- `P = min(max(1, floor(N/2)), M.length)`. Person `i < 2P` → team `floor(i/2)`; `i ≥ 2P` → team `(i − 2P) mod P`.
- `base = floor(M/P)`, `extra = M mod P`; capacity of team `k` = `base + (k ≥ P − extra ? 1 : 0)`.
- Ideal team of month index `m`: `m < base·P` → `m mod P`, else `P − extra + (m − base·P)`.
- Team blocks = union of members' blocks restricted to `M`.
- Search months in order; candidates: ideal team, then teams 0…P−1; a candidate needs free capacity and no block. Backtrack; memoise failed `(m, counts)` states.
- No solution: ignore blocks of teams ≥ `P − d` for `d = 1, 2, …, P` until one is found. `overridden` = months assigned to a team whose original blocks contain them.

- [ ] Step 1: tests: N ∈ {0,1,2,3,10,11,22,23,24,25,30} × December on/off without blocks: each month exactly once; `N ≥ 4` → team sizes 2–3; month counts differ ≤ 1; extra months on the last teams; leftovers on the first teams; N = 10 matches the spec's example table exactly. With blocks: blocks honoured when possible (e.g. team 1 blocks January → January goes elsewhere, team 1 still has its count); everyone blocks December with December on → completes, December in `overridden`, given to the last team; December blocks ignored when December is off; deterministic (same input twice → equal).
- [ ] Step 2: run `npx vitest run test/game/months.test.ts` → FAIL (module missing).
- [ ] Step 3: implement.
- [ ] Step 4: run → PASS. Commit.

### Task 2: Settings, blocks and the room view on the server

**Files:**
- Modify: `src/shared/contracts.ts`, `src/server/db/schema.ts`, `src/server/rooms.ts`
- Create: `drizzle/0004_blocked_months.sql` (+ meta via `npm run db:generate`)
- Test: `test/rooms.test.ts`, `test/contracts.test.ts`

**Interfaces:**
- Consumes: `assignMonths`, `MonthDraw`, `MAX_BLOCKED_MONTHS` (Task 1).
- Produces:
  - `settingsSchema` + `draw: z.enum(["gifts","months"])`, `includeDecember: z.boolean()`, `maxBlockedMonths: z.int().min(0).max(MAX_BLOCKED_MONTHS)`; `defaultSettings` gets `"gifts"`, `true`, `3`.
  - `MONTHS_SIX_MESSAGE = "{name} hat eine 6 gewürfelt und ist Platz {platz}!"` exported from contracts next to the gift default (export the gift default as `GIFTS_SIX_MESSAGE`).
  - client message `set_blocked_months { months: z.array(z.int().min(1).max(12)).max(MAX_BLOCKED_MONTHS) }` (oneself only).
  - `RoomView.room.blockedCounts: number[]` (length 12, index 0 = January; players only).
  - `RoomView.monthDraw: MonthDraw | null` (set when `draw === "months"` and status `finished`).
  - viewer member + `blockedMonths: number[]`.

- [ ] Step 1: tests (rooms.test.ts, real PostgreSQL): set and read own blocks; refused outside the lobby (`not_in_lobby`), duplicates/invalid months/over the limit/December while off (`invalid_months`), blocks count only players, other clients see counts but no names (search the raw state JSON for the user id next to a month: only `viewer.blockedMonths` of the owner); lowering `maxBlockedMonths` to 1 trims to the lowest month, December off drops December; a finished months room carries `monthDraw` built from `giftOrder` and blocks; a gifts room has `monthDraw: null`; a room whose stored settings lack the new keys loads with the defaults (update the row's jsonb directly). Contracts test: the new message validates.
- [ ] Step 2: run them → FAIL.
- [ ] Step 3: schema column `blockedMonths: smallint().array().notNull().default(sql\`'{}'\`)`; `npm run db:generate` and rename the file to `0004_blocked_months.sql`. `Member.blockedMonths`; `read()` selects it and spreads `{ ...defaultSettings, ...row.settings }`. Handler `set_blocked_months`: lobby only, sorted unique, within `drawnMonths(includeDecember)` and the limit, else `fail("invalid_months", "Diese Monate lassen sich nicht sperren.")`; no event (hosts must not see names either); `commit` with `write` + `apply`. `update_settings`: after merging, trim every member's blocks to the new limit and months, writing only changed rows in the same `commit`. `roomView`: counts and `monthDraw`; `sendState`: own `blockedMonths`.
- [ ] Step 4: `npm run typecheck && TEST_DATABASE_URL=… npx vitest run` → all PASS. Commit.

### Task 3: Web

**Files:**
- Modify: `src/web/lib/room.ts`, `src/web/views/Lobby.tsx`, `src/web/views/Game.tsx`, `src/web/views/Result.tsx`, `src/web/components/HowTo.tsx` (only if it names gifts), `src/web/style.css`
- Test: `test/web.test.ts`

**Interfaces:**
- Consumes: Task 2 view fields, `MONTH_NAMES`, `GIFTS_SIX_MESSAGE`, `MONTHS_SIX_MESSAGE`.
- Produces (room.ts):
  - `drawSwitch(settings: Settings, draw: Settings["draw"]): Partial<Settings>` → `{ draw }` plus `sixMessage` swapped when it equals the other mode's default.
  - `monthResultText(view: RoomView): string` → `Monate: <room>` then `Januar: A, B` per month, ` (trotz Sperre)` after overridden months.
  - `resultText` delegates to it in months mode.

- [ ] Step 1: tests: `drawSwitch` swaps only an untouched default, both directions; `monthResultText` for a 4-person view with one overridden month; `resultText` unchanged for gifts.
- [ ] Step 2: run → FAIL. Step 3: implement helpers, then UI: Settings get "Was wird verlost?" (radio Geschenk-Reihenfolge / Monate), and in months mode "Dezember mitverlosen" (Switch) and "Monate sperren: bis zu" (select 0–3). Lobby section "Monate sperren" for members in months mode with limit > 0: one toggle button per drawn month (`aria-pressed`), count badge per month, hint "Du kannst bis zu N Monate sperren, in denen du nicht kannst." Game/Result: title "Reihenfolge" instead of "Geschenk-Reihenfolge", `lastGiftText` "→ Platz N", reset question and ribbon "Fertig! So werden die Monate verteilt:", result table Monat | Team with a marker for overridden months.
- [ ] Step 4: `npm run lint && npm run typecheck && npx vitest run` → PASS. Commit.

### Task 4: Docs and privacy

**Files:**
- Modify: `src/server/legal.ts` (privacy text: blocked months, purpose, deletion with the room), `docs/data-and-deletion.md`, `docs-tech/spec.md` (short "Month draw" section linking the design), `docs-tech/decisions.md` (server computes the draw; blocks without events), the design doc status.
- Test: `test/legal.test.ts` if it pins the privacy text; `test/docs.test.ts` must stay green.

- [ ] Step 1: edit; Step 2: full check `npm run lint && npm run typecheck && TEST_DATABASE_URL=… npm test` → PASS. Commit.

### Task 5: See it working

- [ ] Start the app locally against the test PostgreSQL, play a test room in months mode with simulated players (host blocks a month), screenshot lobby and result, check the copy text. Push the branch, open the PR (alerts and open PRs checked first).
