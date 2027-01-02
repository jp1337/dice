// Month draw (docs-tech/specs/2026-12-21-month-draw-design.md): who organises which month, from the order of
// sixes. Pure; the server runs it because the blocks behind it are private.

import { DEFAULT_TEAM_SIZE } from "../constants.js";
import { type Teams, formTeams, teamsByPlace } from "./teams.js";

export type MonthTeam = { members: string[]; months: number[] }; // months ascending, 1 = January
export type MonthDraw = { teams: MonthTeam[]; overridden: number[] }; // overridden: months given against a block, unless the team is one person: the mark would name them

export const drawnMonths = (includeDecember: boolean) => Array.from({ length: includeDecember ? 12 : 11 }, (_, i) => i + 1);

// teams: set in the lobby, else formed from the places by teamSize.
export function assignMonths(order: readonly string[], blocks: ReadonlyMap<string, readonly number[]>, selection: boolean | readonly number[], teamSize = DEFAULT_TEAM_SIZE, teams: Teams = new Map()): MonthDraw {
  const months = typeof selection === "boolean" ? drawnMonths(selection) : [...selection];
  if (order.length === 0) return { teams: [], overridden: [] };
  const members = teams.size > 0 ? teamsByPlace(order, teams) : formTeams(order, teamSize, months.length); // one team per month at most
  const p = members.length;
  // Months in turns; the months of the last incomplete turn go to the last teams.
  const base = Math.floor(months.length / p);
  const extra = months.length % p;
  const capacity = members.map((_, k) => base + (k >= p - extra ? 1 : 0));
  const ideal = (m: number) => (m < base * p ? m % p : p - extra + (m - base * p));
  const blocked = members.map((team) => new Set(team.flatMap((id) => blocks.get(id) ?? []).filter((m) => months.includes(m))));

  // Without a solution, the blocks of the last team give way first, then of the last two, and so on:
  // an early six keeps its blocks longest. With every block dropped the ideal turns always fit.
  for (let dropped = 0; dropped <= p; dropped++) {
    const honoured = blocked.map((set, k) => (k < p - dropped ? set : new Set<number>()));
    const assigned = search(months, p, capacity, ideal, honoured);
    if (!assigned) continue;
    return {
      teams: members.map((team, k) => ({ members: team, months: months.filter((_, m) => assigned[m] === k) })),
      overridden: months.filter((month, m) => blocked[assigned[m]!]!.has(month) && members[assigned[m]!]!.length > 1),
    };
  }
  throw new Error("unreachable: the ideal assignment ignores every block");
}

// The best assignment that honours the blocks, or null. Cost, in this order: months back to back for one
// team (a run of three costs more than two separate pairs), then months off the ideal turn. Dynamic
// programming over (month, counts per team, last team, run length); ties keep the ideal team, then team 1, 2, ….
function search(months: number[], p: number, capacity: number[], ideal: (m: number) => number, blocked: Set<number>[]) {
  const ADJACENT = 1000; // above any sum of off-turn months (at most 12)
  const counts = new Array<number>(p).fill(0);
  const memo = new Map<string, { cost: number; team: number }>();
  // Counts determine the month. A full team cannot play again, so its identity and run no longer matter.
  const stateKey = (last: number, run: number) =>
    last === -1 || counts[last] === capacity[last] ? counts.join(",") : `${last}:${run}:${counts.join(",")}`;
  const runLength = (m: number, sameTeam: boolean, run: number) => sameTeam && months[m] === months[m - 1]! + 1 ? run + 1 : 1;
  const best = (m: number, last: number, run: number): number => {
    if (m === months.length) return 0;
    const key = stateKey(last, run);
    const known = memo.get(key);
    if (known) return known.cost;
    const first = ideal(m);
    let result = { cost: Infinity, team: -1 };
    for (const k of [first, ...Array.from({ length: p }, (_, i) => i).filter((i) => i !== first)]) {
      if (counts[k]! >= capacity[k]! || blocked[k]!.has(months[m]!)) continue;
      const nextRun = runLength(m, k === last, run);
      const here = (k === first ? 0 : 1) + (nextRun > 1 ? ADJACENT * 12 ** (nextRun - 2) : 0);
      if (here >= result.cost) continue; // cannot beat it: the ideal team comes first, so this ends most searches at once
      counts[k]!++;
      const cost = here + best(m + 1, k, nextRun);
      counts[k]!--;
      if (cost < result.cost) result = { cost, team: k };
    }
    memo.set(key, result);
    return result.cost;
  };
  if (best(0, -1, 0) === Infinity) return null;
  // Walk the remembered choices forward.
  const assigned: number[] = [];
  let last = -1;
  let run = 0;
  for (let m = 0; m < months.length; m++) {
    const k = memo.get(stateKey(last, run))!.team;
    assigned[m] = k;
    counts[k]!++;
    run = runLength(m, k === last, run);
    last = k;
  }
  return assigned;
}
