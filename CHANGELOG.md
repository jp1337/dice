# Changelog

## Unreleased

### Added

- A yearly bingo next to the rooms: one private 5 × 5 card per person and year, saved automatically, published once and then stamped with an emoji (🦆 ❤️ ⭐ 🐸 🎉 🔥 ✅), with progress, bingos and read-only comparisons.
- Hosts and co-hosts switch every single month on or off before drawing; a switched-off month is never drawn and keeps its block for later.

### Changed

- The month draw no longer knows only December: the December switch became twelve month switches, and rooms that had December switched off keep drawing January to November.
- The privacy notice names the bingo and its retention (90 days past the year).

## 0.1.0 - 2026-12-29

### Added

- Sign in with Discord, open a room for server members, and play a server-run dice game with turn order, bonus dice and a pause on every six. [#7](https://github.com/jp1337/dice/pull/7), [#12](https://github.com/jp1337/dice/pull/12), [#13](https://github.com/jp1337/dice/pull/13)
- Hosts can name co-hosts and rehearse in test rooms with simulated players. [#13](https://github.com/jp1337/dice/pull/13), [#31](https://github.com/jp1337/dice/pull/31)
- A rules guide and a sound when your turn starts help players follow the game. [#29](https://github.com/jp1337/dice/pull/29), [#37](https://github.com/jp1337/dice/pull/37)
- The month draw assigns months to teams, can leave out December, and honors blocked months where possible. Hosts can choose a team size from one to five. [#72](https://github.com/jp1337/dice/pull/72), [#76](https://github.com/jp1337/dice/pull/76)
- Hosts and co-hosts can draw and adjust teams in the lobby. If no teams are set, dice results still form the teams. [#77](https://github.com/jp1337/dice/pull/77)

### Changed

- A single room link supports read-only guests when the host turns on public access. [#25](https://github.com/jp1337/dice/pull/25)
- Hosts can turn reactions on or off for everyone in the room. [#34](https://github.com/jp1337/dice/pull/34)
- Players with the same displayed name get numbered names in join order. [#42](https://github.com/jp1337/dice/pull/42)
- The month result spreads a team's months where possible and shows names beside the month without horizontal scrolling. [#73](https://github.com/jp1337/dice/pull/73), [#75](https://github.com/jp1337/dice/pull/75)
- One sound switch controls game sounds, and the six banner respects the dark theme. [#76](https://github.com/jp1337/dice/pull/76)
- The privacy notice names the legal basis for processing. [#74](https://github.com/jp1337/dice/pull/74)

### Fixed

- The month draw skips redundant search states to finish faster without changing the assignment rules. [#84](https://github.com/jp1337/dice/pull/84), [#77](https://github.com/jp1337/dice/pull/77)
- A six on the final roll shows its banner. [#41](https://github.com/jp1337/dice/pull/41)

### Security

- Client addresses are shortened before logging; the privacy notice explains log and backup retention. [#18](https://github.com/jp1337/dice/pull/18)
