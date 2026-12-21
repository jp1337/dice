// Teams of the month draw (docs-tech/specs/2026-12-22-teams-in-lobby-design.md): drawn or set in the lobby,
// or formed from the places after the game. Pure; randomness comes in, the server passes crypto.randomInt.
import { type DecideContext, shuffle } from "./decide.js";

type RandomInt = DecideContext["randomInt"];
export type Teams = ReadonlyMap<string, number>; // team number by user id; people without a team are left out

// Consecutive people form a team (by two: 1+2, 3+4, …); leftovers join team 1, 2, … in turn. As many teams as
// bring them closest to size (9 people by 5: 5 + 4, not one team of 9), at most maxTeams.
export function formTeams(order: readonly string[], size: number, maxTeams: number): string[][] {
  const n = order.length;
  if (n === 0) return [];
  const count = Math.min(Math.max(1, Math.floor((n + Math.floor((size - 1) / 2)) / size)), maxTeams);
  const each = Math.min(size, Math.floor(n / count));
  const teams: string[][] = Array.from({ length: count }, () => []);
  order.forEach((id, i) => teams[i < each * count ? Math.floor(i / each) : (i - each * count) % count]!.push(id));
  return teams;
}

export const drawTeams = (players: readonly string[], size: number, maxTeams: number, randomInt: RandomInt): Teams =>
  new Map(formTeams(shuffle(players, randomInt), size, maxTeams).flatMap((team, i) => team.map((id) => [id, i + 1] as const)));

export function freeTeam(teams: Teams) {
  const used = new Set(teams.values());
  let team = 1;
  while (used.has(team)) team++;
  return team;
}

// The smallest team, drawn among equals. teams must not be empty.
export function joinSmallest(teams: Teams, randomInt: RandomInt) {
  const sizes = new Map<number, number>();
  for (const team of teams.values()) sizes.set(team, (sizes.get(team) ?? 0) + 1);
  const least = Math.min(...sizes.values());
  const smallest = [...sizes].filter(([, size]) => size === least).map(([team]) => team);
  return smallest[randomInt(0, smallest.length)]!;
}

// At the start, the teams of the players who have none; empty when nobody has one (the dice form the teams).
// Enough of them for a team of their own form one, so one team set by hand does not swallow everyone; the
// rest join the smallest.
export function fillTeams(players: readonly string[], teams: Teams, size: number, maxTeams: number, randomInt: RandomInt): Teams {
  const added = new Map<string, number>();
  if (teams.size === 0) return added;
  const all = new Map(teams);
  const join = (id: string, team: number) => {
    all.set(id, team);
    added.set(id, team);
  };
  const waiting = shuffle(players.filter((id) => !teams.has(id)), randomInt);
  const opened = Math.max(0, Math.min(Math.floor(waiting.length / size), maxTeams - new Set(teams.values()).size));
  for (let i = 0; i < opened; i++) {
    const team = freeTeam(all);
    for (const id of waiting.splice(0, size)) join(id, team);
  }
  for (const id of waiting) join(id, joinSmallest(all, randomInt));
  return added;
}

// People with a place, by team; the team whose member got the first place comes first.
export function teamsByPlace(order: readonly string[], teams: Teams): string[][] {
  const byTeam = new Map<number, string[]>();
  for (const id of order) {
    const team = teams.get(id);
    if (team !== undefined) byTeam.set(team, [...(byTeam.get(team) ?? []), id]);
  }
  return [...byTeam.values()];
}
