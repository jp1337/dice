# Month draw: design

Status: draft for approval, 2026-12-21. Extends [spec](../spec.md).

## Why

The community holds one event per month. Organising always falls to the same person. At the year-end
event (in a few days) the game decides who organises which month next year: fair by dice, and
binding for the whole year. Two people per month, so organisers support each other like a school
group project.

## Goals

- A room can draw **months** instead of a gift order, with or without December.
- Two people per month; every month covered, also with fewer people than slots.
- Usable at the event in a few days: no new event types, no migration.

## Non-goals

- Blocking months a person cannot do (exams, holidays). Proposal: later, not before the event.
- Random assignment of leftovers. Everything follows from the dice order, so undo and reset keep
  working unchanged.
- Year labels, calendar export.

## Anti-goals

- A result that changes after it was shown, or that one person can steer.
- Months nobody organises while people are left without a month.

## Approaches

| | Approach | Trade-off |
| --- | --- | --- |
| **1 (picked)** | Room setting; the result view derives teams and months from `giftOrder` with a pure function | No new events, no migration; undo and reset work as before |
| 2 | Separate page fed with the copied result text | A second tool and extra steps during a live event |
| 3 | Server stores the assignment as an event | Needed only for server-side randomness; new event type, reducer and tests days before the event |

## Rules

Decided by the operator: teams of two from the dice order, months handed out in turns, December
selectable. The details marked *proposal* are the builder's suggestion.

- `M` = 12 months, or 11 without December. `N` = people with a place (`giftOrder.length`).
- Teams: `P = min(max(1, floor(N / 2)), M)`. Places 1+2 form team 1, 3+4 team 2, and so on.
- Leftovers (odd `N`, or `N > 2M`) join team 1, 2, … in turn. *Proposal:* an early six means help
  in a team of three.
- Months go to teams in turns: January team 1, February team 2, … team `P`, then team 1 again.
  The months of the last incomplete turn go to the **last** teams. *Proposal:* an early six means
  fewer months. Months stay spread across the year.
- A game ended early ("Spiel beenden") draws among the people who have a place.

Example, `N = 10` (5 teams):

| | Team 1 | Team 2 | Team 3 | Team 4 | Team 5 |
| --- | --- | --- | --- | --- | --- |
| with December (12) | Jan, Jun | Feb, Jul | Mar, Aug | Apr, Sep, Nov | May, Oct, Dec |
| without (11) | Jan, Jun | Feb, Jul | Mar, Aug | Apr, Sep | May, Oct, Nov |

## Interface

- **Lobby (hosts):** "Was wird verlost?" Geschenk-Reihenfolge / Monate. With Monate a checkbox
  "Dezember mitverlosen", default on (*proposal*). Changeable only in the lobby, like the rules.
- **Six banner:** switching the mode swaps the default text if it is still the other mode's default;
  month default *proposal*: `{name} hat eine 6 gewürfelt und ist Platz {platz}!`
- **During the game:** the list is titled "Reihenfolge". Months appear only at the end, because they
  depend on the final number of people.
- **Result:** table month → team names, copyable as text (`Januar: A, B` per line). The reset
  question and other texts that name gifts follow the mode.

## Data

- `settings` gets `draw: "gifts" | "months"` (default `gifts`) and `includeDecember: boolean`
  (default `true`).
- Rooms stored before lack both: read settings as `{ ...defaultSettings, ...stored }`.
- One pure function in `src/shared/game/`, e.g. `assignMonths(order, includeDecember)`.

## Tests

Unit tests of the pure function for `N` = 0, 1, 2, 3, 10, 11, 22, 23, 24, 25, 30, each with and
without December: every month has exactly one team; teams have 2–3 people once `N ≥ 4`; months per
team differ by at most one; extra months go to the last teams, leftovers to the first. Plus a view
test for the result text and an old-room settings test.

## Left to the builder

Component layout, names, wording beyond the texts above.
