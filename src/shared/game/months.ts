// Month draw (docs-tech/specs/2026-12-21-month-draw-design.md): who organises which month, from the order of
// sixes. Pure; the server runs it because the blocks behind it are private.

export type MonthTeam = { members: string[]; months: number[] }; // months ascending, 1 = January
export type MonthDraw = { teams: MonthTeam[]; overridden: number[] }; // overridden: months given against a block

export const drawnMonths = (includeDecember: boolean) => Array.from({ length: includeDecember ? 12 : 11 }, (_, i) => i + 1);

export function assignMonths(order: readonly string[], blocks: ReadonlyMap<string, readonly number[]>, includeDecember: boolean): MonthDraw {
  const months = drawnMonths(includeDecember);
  const n = order.length;
  if (n === 0) return { teams: [], overridden: [] };
  const p = Math.min(Math.max(1, Math.floor(n / 2)), months.length);
  // Places 1+2 form team 1, 3+4 team 2, …; leftovers join team 1, 2, … in turn.
  const members: string[][] = Array.from({ length: p }, () => []);
  order.forEach((id, i) => members[i < 2 * p ? Math.floor(i / 2) : (i - 2 * p) % p]!.push(id));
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
      overridden: months.filter((month, m) => blocked[assigned[m]!]!.has(month)),
    };
  }
  throw new Error("unreachable: the ideal assignment ignores every block");
}

// Depth-first through the months in calendar order, trying the ideal team first, then teams 1, 2, ….
// Failed (month, counts) states are remembered, so an impossible case ends quickly.
function search(months: number[], p: number, capacity: number[], ideal: (m: number) => number, blocked: Set<number>[]) {
  const assigned: number[] = [];
  const counts = new Array<number>(p).fill(0);
  const failed = new Set<string>();
  const step = (m: number): boolean => {
    if (m === months.length) return true;
    const key = `${m}:${counts.join(",")}`;
    if (failed.has(key)) return false;
    const first = ideal(m);
    for (const k of [first, ...Array.from({ length: p }, (_, i) => i).filter((i) => i !== first)]) {
      if (counts[k]! >= capacity[k]! || blocked[k]!.has(months[m]!)) continue;
      counts[k]!++;
      assigned[m] = k;
      if (step(m + 1)) return true;
      counts[k]!--;
    }
    failed.add(key);
    return false;
  };
  return step(0) ? assigned : null;
}
