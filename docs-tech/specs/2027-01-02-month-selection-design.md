# Month selection: design

Status: approved 2027-01-02 by the operator, implemented on branch `feature/months-and-bingo`. Replaces the
December switch of [2026-12-21-month-draw-design.md](2026-12-21-month-draw-design.md).

## Why

At the yearly planning event the community draws months for its events. Not everybody can do every month:
some are away in a fixed holiday month, some in another one. The old switch only knew December, so the
operator had to ask around and people had to say what they could not do.

## Goals

- Hosts and co-hosts switch every month on or off individually in the lobby, next to the draw mode.
- The draw uses exactly the switched-on months; a switched-off month is never assigned and shows no block
  count.
- Rooms stored with the old setting keep their behaviour.

## Non-goals

- A second switch for the year or a month set saved across rooms.
- Blocking more months than `maxBlockedMonths`; only the December rule had a limit, the month limit stays.

## Approaches

| | Approach | Trade-off |
| --- | --- | --- |
| **1 (picked)** | `settings.activeMonths: number[]` (1–12, sorted, unique) plus a `set_month` message per switch | One click, no form; two hosts clicking at once both count (applied to the latest state) |
| 2 | One `update_settings` with the whole list from the client | A host clicking with a stale state silently re-enables a month another host just switched off |
| 3 | Keep `includeDecember` and add `includeNovember` and so on | Unreadable settings object, a new field per idea |

## Rules

- All twelve months are on by default. At least one month must stay on; switching the last one off is
  refused with `invalid_months`.
- `set_month` is lobby-only, host and co-host only, like the other settings.
- A blocked month that is switched off keeps its stored block but does not count (nobody sees its count).
  Switching the month back on brings the block back; stored blocks are never trimmed.
- Teams: the maximum is the number of switched-on months. A room that drew teams for twelve months and then
  switched months off keeps the teams; at the start the count is checked again (`too_many_teams`).
- Joining an existing team never increases the number of teams, so gradual merges stay possible after months
  were removed.
- The draw hands the switched-on months out in calendar order; two switched-on months that are not
  consecutive in the calendar (January and March) are not treated as "back to back" for the adjacency cost.

## Interface

- **Lobby (hosts):** under "Was wird verlost? → Monate" twelve buttons with the German month names, on/off,
  each press sending `set_month`; plus a hint when only one month is left on.
- **Lobby (players):** unchanged: the same twelve buttons block months, with counts. A switched-off month is
  not shown as blockable.
- **Result:** shows only the switched-on months.

## Data

- `settings.includeDecember` becomes `settings.activeMonths: number[]` (zod: 1–12 entries, 1..12, unique,
  sorted on the server). No migration: room settings are a JSON column read as
  `{ ...defaultSettings, activeMonths: drawnMonths(includeDecember !== false), ...stored }`, so an old room
  with the switch off keeps January to November.
- `drawnMonths` stays for the legacy mapping; `assignMonths` takes `boolean | readonly number[]` so an old
  call still means the old thing.
- Tests: pure function for sparse selections (gaps, single month, no adjacency), server tests for
  `set_month` (rights, lobby only, minimum, old rooms), view test for the buttons.

## Left to the builder

Wording, button layout and whether the switches sit next to or above the block buttons.
