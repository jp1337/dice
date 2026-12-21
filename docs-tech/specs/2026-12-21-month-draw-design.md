# Month draw: design

Status: approved 2026-12-21, including month blocking; implemented on branch `month-draw`. Extends [spec](../spec.md).

## Why

The community holds one event per month. Organising always falls to the same person. At the year-end
event (in a few days) the game decides who organises which month next year: fair by dice, and
binding for the whole year. Two people per month, so organisers support each other like a school
group project.

## Goals

- A room can draw **months** instead of a gift order, with or without December.
- Two people per month; every month covered, also with fewer people than slots.
- Each player can block up to three months they cannot do (exams, holidays); the draw respects them.
- Usable at the event in a few days: no new event types.

Implementation note: the server, not the result view, runs `assignMonths`, so blocks never reach other clients
(see [decisions](../decisions.md)).

## Non-goals

- Random assignment of leftovers. Everything follows from the dice order, so undo and reset keep
  working unchanged.
- Year labels, calendar export.

## Anti-goals

- A result that changes after it was shown, or that one person can steer.
- Months nobody organises while people are left without a month.

## Approaches

| | Approach | Trade-off |
| --- | --- | --- |
| **1 (picked)** | Room setting; the result view derives teams and months from `giftOrder` and the blocked months with a pure function | No new events; undo and reset work as before |
| 2 | Separate page fed with the copied result text | A second tool and extra steps during a live event |
| 3 | Server stores the assignment as an event | Needed only for server-side randomness; new event type, reducer and tests days before the event |

## Rules

Decided by the operator: teams of two from the dice order, months handed out in turns, December
selectable. The details marked *proposal* are the builder's suggestion.

- `M` = 12 months, or 11 without December. `N` = people with a place (`giftOrder.length`).
- People per month: room setting `teamSize` 1–5, default 2 (operator, 2026-12-22). Below, two is the example.
- Teams: as many as bring them closest to `teamSize`, `P = min(max(1, floor((N + floor((teamSize - 1) / 2)) / teamSize)), M)`;
  for two that is `floor(N / 2)`. Places 1+2 form team 1, 3+4 team 2, and so on. *Proposal:* 9 people by
  five are 5 + 4, not one team of nine.
- Leftovers (`N` not divisible, or more people than `teamSize × M`) join team 1, 2, … in turn. *Proposal:* an early six means help
  in a team of three.
- Months go to teams in turns: January team 1, February team 2, … team `P`, then team 1 again.
  The months of the last incomplete turn go to the **last** teams. *Proposal:* an early six means
  fewer months. Months stay spread across the year.
- A game ended early ("Spiel beenden") draws among the people who have a place.

### Blocked months

Decided by the operator: blocking is part of this change. Everything below is a *proposal*.

- In the lobby every player marks up to `maxBlockedMonths` months (room setting 0–3, default 3;
  0 hides blocking). Only for themselves; locked when the game starts, kept across a reset.
- A team's blocked months are the union of its members' blocks.
- Assignment: the round-robin above is the ideal. Among all assignments that respect the blocks and
  the month counts above, the search takes the one with the fewest months back to back for one team
  (a run of three weighs more than two separate pairs), then the fewest months off the ideal turn;
  ties go to the ideal team, then team 1, 2, …. Same input, same result; at most 12 months, so the
  search is instant. (Changed 2026-12-21 after the live test: the first version took the first fit
  in calendar order and gave one team August to November in a row. Without December the ideal itself
  puts October and November on one team; the search now swaps September and October instead.)
- No assignment possible (e.g. everyone blocked December): ignore the blocks of the last team and
  search again, then of the last two teams, and so on. An early six means your blocks hold longest.
  The result marks every month given against a block, except for a team of one: the mark would name the person.
- Everyone sees how often each month is blocked (counts only, no names), so people can spread
  their blocks. Hosts see no more than that.

Example, `N = 10` (5 teams):

| | Team 1 | Team 2 | Team 3 | Team 4 | Team 5 |
| --- | --- | --- | --- | --- | --- |
| with December (12) | Jan, Jun | Feb, Jul | Mar, Aug | Apr, Sep, Nov | May, Oct, Dec |
| without (11) | Jan, Jun | Feb, Jul | Mar, Aug | Apr, Sep | May, Oct, Nov |

## Interface

- **Lobby (hosts):** "Was wird verlost?" Geschenk-Reihenfolge / Monate. With Monate a checkbox
  "Dezember mitverlosen", default on (*proposal*), and "Monate sperren: bis zu 0–3". Changeable only
  in the lobby, like the rules.
- **Lobby (players):** twelve month buttons (eleven without December) to block up to the limit,
  each with the count of blocks by everyone.
- **Six banner:** switching the mode swaps the default text if it is still the other mode's default;
  month default *proposal*: `{name} hat eine 6 gewürfelt und ist Platz {platz}!`
- **During the game:** the list is titled "Reihenfolge". Months appear only at the end, because they
  depend on the final number of people.
- **Result:** table month → team names, copyable as text (`Januar: A, B` per line); a month given
  against a block is marked. The reset
  question and other texts that name gifts follow the mode.

## Data

- `settings` gets `draw: "gifts" | "months"` (default `gifts`) and `includeDecember: boolean`
  (default `true`).
- `settings` also gets `maxBlockedMonths: 0–3` (default 3) and `teamSize: 1–5` (default 2).
- Rooms stored before lack these: read settings as `{ ...defaultSettings, ...stored }`.
- `room_members.blocked_months smallint[] not null default '{}'` (migration). Deleted with the room
  or the user like the rest of the row; add it to `docs/data-and-deletion.md` and the privacy page.
- New client message to set one's own blocks (lobby only, months valid for the room, at most the
  limit; validated on the server). Counts go to everyone in the room `state`, one's own months to
  oneself.
- One pure function in `src/shared/game/`, e.g. `assignMonths(order, blocks, includeDecember, teamSize)`.

## Tests

Unit tests of the pure function for `N` = 0, 1, 2, 3, 10, 11, 22, 23, 24, 25, 30, each with and
without December: every month has exactly one team; teams have 2–3 people once `N ≥ 4`; months per
team differ by at most one; extra months go to the last teams, leftovers to the first. With blocks:
no month against a block when an assignment exists; the fallback drops the last teams' blocks first
and marks those months; same input gives the same result. Server tests: blocks only in the lobby,
only one's own, at most the limit, invalid months refused, counts without names. Plus a view test
for the result text and an old-room settings test.

## Left to the builder

Component layout, names, wording beyond the texts above.
