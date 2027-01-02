# Yearly bingo: design

Status: approved 2027-01-02 by the operator (request from the community's Discord), implemented on branch
`feature/months-and-bingo`. Extends [spec.md](../spec.md).

## Why

The community meets once a month. For 2027 it wants a bingo that lives the whole year: everybody fills a
5 × 5 card with things they want to happen, and during the monthly events everyone compares and stamps what
has come true. A Word document with 25 squares would be the fallback; a page that saves the card and stamps
it with emoji is the point of the request.

## Goals

- One card per person and year, reachable all year at `/bingo`, without a room and without a game.
- Fill it in over days, saved automatically, private while it is a draft.
- Publish it once, then stamp it with an emoji whenever something happens.
- Compare cards with everyone else at the monthly event (progress and bingos).
- Works for 2027 and every later year, not only the next one.

## Non-goals

- Several cards per person and year, or a card per room or event.
- Guests (without a session) reading or writing cards.
- Editing the texts after publishing; the card is the commitment for the year.
- Sharing a card outside the Discord community, or an image export.

## Anti-goals

- Losing a card because the app deletes inactive accounts (see Retention).
- Two browsers overwriting each other's card silently.
- A draft that anyone else can read, hosts or co-hosts included.

## Approaches

| | Approach | Trade-off |
| --- | --- | --- |
| **1 (picked)** | Own table `bingo_cards` and a JSON API (`GET`/`PUT /api/bingo/:year`) next to the room WebSocket | No new WebSocket message, no room coupling; a page refresh is enough, autosave can debounce |
| 2 | Cards as `game_events` of a hidden room | Event log, reducer and history filtering all assume a game; retention would follow room cleanup |
| 3 | Cards in the browser (localStorage) | Lost with the browser profile, no comparison, no other device |

## Rules

- **Year:** the current UTC year, at least 2027 (`FIRST_YEAR`, `oldestBingoYear()`); the page can show an
  earlier year while it is still readable and the next one. Older years answer 400.
- **Draft:** one card per person and year, created on the first save. 25 cells, each at most `CELL_MAX`
  (120) characters or empty; whitespace alone counts as empty. A cell is free text others see after
  publishing, so it follows the same rule as a nickname (NFC, trimmed, no invisible or control characters,
  120 characters counted as characters, so an emoji counts once).
- **Autosave:** the client saves 450 ms after the last keystroke and only when nothing is in flight or in
  error; it warns before leaving the page while unsaved changes exist.
- **Optimistic lock:** every write carries the `revision` it was read with. A write on a stale revision is
  refused with 409 and changes nothing; the client keeps the text and offers a reload. Creating the first
  card is a write with revision 0 and refuses to overwrite an existing row.
- **Publish:** only with all 25 cells filled, only with the revision it was read with, only after a
  confirmation dialog. After that the texts cannot change — a save of a published card is refused.
- **Stamps:** after publishing, the owner stamps a cell with one of `STAMPS` (🦆 ❤️ ⭐ 🐸 🎉 🔥 ✅) or removes
  the stamp (`null`). Someone else's card cannot be stamped (403). Changing a stamp replaces it, a stamp on a
  published card needs no confirmation.
- **Progress:** number of stamped cells and the completed lines (five rows, five columns, two diagonals).
  A stamp that forms a new line shows confetti on the owner's screen.
- **Compare:** the year's published cards with the display name and their progress, read-only; drafts are not
  listed, not even for hosts.
- **Retention:** a card lives 90 days past the end of its year (UTC), regardless of `RETENTION_DAYS`; a user
  with a card is never deleted, so nobody loses the stamp collection by being away for a year.

## Interface

- **Start page:** an entry "Jahresbingo" next to the rooms; the page is reachable without a room and works
  before any event.
- **Page `/bingo?jahr=JJJJ`:** year navigation, then either the own draft with 25 text areas, a fill counter
  (`n/25 ausgefüllt`), the save state and a "Veröffentlichen" button (disabled until all cells are filled and
  nothing is unsaved), or the own published card with the stamp palette, the score (`n/25 · m Bingos`) and
  the comparisons below it. Without a session the page shows the login prompt instead.
- **Errors:** 409 stale revision ("copy your text and reload"), 401 expired session, 429 and 5xx are
  retried by hand through a button; nothing is saved silently lost.

## Data

- New table `bingo_cards` (migration `0006_bingo`): `year smallint`, `owner uuid → users (on delete cascade)`,
  `revision integer` (default 1), `cells jsonb` (25 strings), `published boolean` (default false),
  `stamps jsonb` (index → emoji), `primary key (year, owner)`.
- Cleanup: `delete from bingo_cards where year < oldestBingoYear()` (a whole year plus 90 days, independent
  of `RETENTION_DAYS`), and the user rule gains `and not exists (select 1 from bingo_cards ...)`.
- Privacy notice and `docs/data-and-deletion.md`: what is stored, that a draft is private, who sees a
  published card, and both retention rules.
- Client-side pure logic in `src/shared/bingo.ts` (`STAMPS`, `CELL_MAX`, `FIRST_YEAR`, `oldestBingoYear`,
  `bingoProgress`), free of zod so the browser bundle stays zod-free; the cell rule stays in
  `src/shared/contracts.ts` (`bingoCellsSchema`).

## Tests

API tests against real PostgreSQL: card per year, drafts stay private, stale writes refused (two writes with
the same revision: one 200, one 409), publish only complete and confirmed, text after publishing locked even
for the owner, stamps only valid ones and only by the owner, empty draft cells allowed and invisible text
refused, retention of card and user through 90 days past the year. Client tests: the start page entry and the
route, draft rendering with 25 text areas and a disabled button, stamps and read-only comparisons, line
counting without double counting.

## Left to the builder

Layout of the grid, wording, the exact stamp set beyond the duck the requester asked for, and whether the
comparison list shows all cards or a chosen few.
