# Teams in the lobby — design

Status: **approved by the operator (2026-12-22), built.** Builds on
[the month draw](2026-12-21-month-draw-design.md).

## Why

Today teams appear only at the end: places 1 and 2 form a team, 3 and 4 the next. The operator wants
hosts to put teams together by hand, or draw them and change them, **before** the game starts.

## Approaches

| | A: teams in the lobby | B: teams after the dice |
| --- | --- | --- |
| Flow | draw or set teams, change them, then roll | roll as today, change teams, then hand out months |
| The dice decide | the order of the teams | who is with whom, until a host changes it |
| Cost | larger change | a new step after the game; rolled results get changed |

Decided by the operator (2026-12-22): **A**.

## Rules

Month draw only.

| Case | Rule |
| --- | --- |
| No teams set | As today: the dice form the teams |
| "Teams auslosen" | The server shuffles all players into teams, as close to "Personen pro Monat" as today |
| Changing | Host and co-hosts move a person to another or a new team; sizes may differ from the setting |
| When | Lobby only. Start locks the teams; a reset keeps them and unlocks them |
| Who sees them | Everyone in the room, guests of a public room too, live |
| Order of the teams | The best place in the team counts: whoever has the first six puts their team first |
| Rolling | Unchanged: everyone rolls until they have a place, and everyone gets their six banner |
| Player without a team at the start | Enough of them for a team ("Personen pro Monat") form their own, else one team set by hand would swallow everyone; whoever is left joins the smallest team, ties are drawn |
| Player added during the game | Joins the smallest team; ties are drawn |
| Player becomes a spectator, or is removed during the game | Leaves the team; an empty team disappears |
| Game ended early | As today, only people with a place get months |
| More teams than months | Refused, also at the start if December was switched off afterwards |
| "Personen pro Monat" changed | Existing teams stay until someone draws again |

The order of the teams keeps its effect on the months: earlier teams keep their blocked months longest,
later teams get the extra months. Months are still shown only at the end, so nobody can move people
towards a month.

## Interface

A "Teams" panel in the lobby. Hosts get a select per person, not drag and drop: it works on a phone,
with a keyboard and with a screen reader.

```
Teams                       [Teams auslosen]  [Teams auflösen]
Team 1   Anna  [Team 1 v]    Ben   [Team 1 v]
Team 2   Carl  [Team 2 v]    Hanna [Team 2 v]
Ohne Team  Dora [wählen v]   (kommt beim Start in ein Team)
```

- Everyone else sees the same list without controls.
- Drawing again and dissolving ask first when teams exist, because they discard manual work.
- Result: as today, months with the names of the team.
- The guide text ("So wird gewürfelt") says which of the two ways applies.

## Data

- `room_members.team smallint null` (migration); null = no team. Deleted with the room or the user.
- Messages, hosts and co-hosts only, lobby only, validated on the server: draw teams, dissolve teams,
  set one person's team.
- One entry per change in the hosts' history.
- `assignMonths` takes finished teams; forming them from the order becomes the fallback.
- `docs/data-and-deletion.md` and the privacy notice name the team.

## Tests

Team order from the first six; uneven teams; blocks and extra months with set teams; no teams = the
results of today; draw sizes for 1–30 people and sizes 1–5; late, removed and spectating players;
members and guests refused; refused while a game runs; too many teams; teams survive a restart and a
reset.

## Not included

Team names, drag and drop, fixed months for a team, teams in the gift draw.
