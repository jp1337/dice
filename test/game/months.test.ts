// Month draw (docs-tech/specs/2026-12-21-month-draw-design.md): teams from the dice order, months in turns,
// blocked months respected where possible.
import { describe, expect, it } from "vitest";
import { type MonthDraw, assignMonths, drawnMonths } from "../../src/shared/game/months.js";

const people = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const none = new Map<string, number[]>();
const monthsOf = (draw: MonthDraw) => draw.teams.flatMap((t) => t.months).sort((a, b) => a - b);

describe("drawnMonths", () => {
  it("lists January to December, or to November without December", () => {
    expect(drawnMonths(true)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(drawnMonths(false)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

it("draws only active months, in calendar order, with at most one team per month", () => {
  const draw = assignMonths(people(8), none, [3, 10]);
  expect(draw.teams.map((team) => team.months)).toEqual([[3], [10]]);
  expect(draw.teams.flatMap((team) => team.members).sort()).toEqual(people(8));
});

it("keeps ideal turns when a calendar gap separates the last team's months", () => {
  expect(assignMonths(people(4), none, [1, 2, 7]).teams.map((team) => team.months)).toEqual([[1], [2, 7]]);
});

describe("assignMonths without blocks", () => {
  it("draws nothing without people", () => {
    expect(assignMonths([], none, true)).toEqual({ teams: [], overridden: [] });
  });

  it("matches the design's example for 10 people", () => {
    const withDec = assignMonths(people(10), none, true);
    expect(withDec.teams).toEqual([
      { members: ["p1", "p2"], months: [1, 6] },
      { members: ["p3", "p4"], months: [2, 7] },
      { members: ["p5", "p6"], months: [3, 8] },
      { members: ["p7", "p8"], months: [4, 9, 11] },
      { members: ["p9", "p10"], months: [5, 10, 12] },
    ]);
    expect(assignMonths(people(10), none, false).teams.map((t) => t.months)).toEqual([[1, 6], [2, 7], [3, 8], [4, 10], [5, 9, 11]]); // not October and November back to back
  });

  it("gives one person all months, and a leftover joins team 1", () => {
    expect(assignMonths(people(1), none, false).teams).toEqual([{ members: ["p1"], months: drawnMonths(false) }]);
    expect(assignMonths(people(3), none, true).teams).toEqual([{ members: ["p1", "p2", "p3"], months: drawnMonths(true) }]);
    expect(assignMonths(people(11), none, true).teams[0]!.members).toEqual(["p1", "p2", "p11"]);
  });

  it("gives every team one month once there are enough people, leftovers from team 1 on", () => {
    const draw = assignMonths(people(25), none, true);
    expect(draw.teams).toHaveLength(12);
    expect(draw.teams.map((t) => t.months)).toEqual(drawnMonths(true).map((m) => [m]));
    expect(draw.teams[0]!.members).toEqual(["p1", "p2", "p25"]);
    expect(assignMonths(people(23), none, false).teams[0]!.members).toEqual(["p1", "p2", "p23"]);
  });

  it.each([0, 1, 2, 3, 10, 11, 22, 23, 24, 25, 30].flatMap((n) => [[n, true] as const, [n, false] as const]))(
    "%i people, December %s: every month once, fair sizes and counts",
    (n, december) => {
      const draw = assignMonths(people(n), none, december);
      if (n === 0) return expect(draw.teams).toEqual([]);
      expect(monthsOf(draw)).toEqual(drawnMonths(december));
      expect(draw.teams.flatMap((t) => t.members).sort()).toEqual(people(n).sort());
      if (n >= 4) for (const t of draw.teams) expect(t.members.length).toBeGreaterThanOrEqual(2);
      const sizes = draw.teams.map((t) => t.members.length);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
      const counts = draw.teams.map((t) => t.months.length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      // Extra months on the last teams: counts never go down from one team to the next.
      expect(counts).toEqual([...counts].sort((a, b) => a - b));
      expect(draw.overridden).toEqual([]);
    },
  );
});

describe("assignMonths with a chosen team size", () => {
  const sizes = (n: number, size: number) => assignMonths(people(n), none, true, size).teams.map((t) => t.members.length);

  it("builds teams as close to the chosen size as the number of people allows", () => {
    expect(sizes(5, 1)).toEqual([1, 1, 1, 1, 1]);
    expect(sizes(9, 3)).toEqual([3, 3, 3]);
    expect(sizes(9, 5)).toEqual([5, 4]); // not one team of nine
    expect(sizes(7, 4)).toEqual([4, 3]);
    expect(sizes(6, 5)).toEqual([6]);
    expect(sizes(3, 5)).toEqual([3]);
    expect(sizes(14, 1)).toEqual([2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]); // never more teams than months
  });

  it("keeps the places together and defaults to two", () => {
    expect(assignMonths(people(6), none, true, 3).teams.map((t) => t.members)).toEqual([["p1", "p2", "p3"], ["p4", "p5", "p6"]]);
    for (let n = 0; n <= 30; n++) expect(assignMonths(people(n), none, true)).toEqual(assignMonths(people(n), none, true, 2));
  });

  it("covers every month and everyone, for every size and number of people", () => {
    for (let size = 1; size <= 5; size++) {
      for (let n = 1; n <= 30; n++) {
        const draw = assignMonths(people(n), none, true, size);
        expect(monthsOf(draw)).toEqual(drawnMonths(true));
        expect(draw.teams.flatMap((t) => t.members).sort()).toEqual(people(n).sort());
      }
    }
  });

  it("never marks a block given up by a team of one: the mark would name the person", () => {
    const all = new Map(people(5).map((p) => [p, [12]]));
    expect(assignMonths(people(5), all, true, 1).overridden).toEqual([]);
    expect(assignMonths(people(5), all, true, 2).overridden).toEqual([12]);
  });
});

describe("assignMonths with blocks", () => {
  it("moves a blocked month to another team and keeps every team's count", () => {
    const blocks = new Map([["p2", [1]]]); // team 1 cannot do January
    const draw = assignMonths(people(10), blocks, true);
    expect(draw.teams[0]!.months).not.toContain(1);
    expect(draw.teams.map((t) => t.months.length)).toEqual([2, 2, 2, 3, 3]);
    expect(monthsOf(draw)).toEqual(drawnMonths(true));
    expect(draw.overridden).toEqual([]);
  });

  it("honours blocks of both members of a team", () => {
    const blocks = new Map([["p1", [1, 6]], ["p2", [2, 7, 3]]]);
    const draw = assignMonths(people(10), blocks, true);
    for (const m of [1, 2, 3, 6, 7]) expect(draw.teams[0]!.months).not.toContain(m);
    expect(draw.overridden).toEqual([]);
  });

  it("still completes when everyone blocks December, and the last team takes it", () => {
    const blocks = new Map(people(10).map((p) => [p, [12]]));
    const draw = assignMonths(people(10), blocks, true);
    expect(monthsOf(draw)).toEqual(drawnMonths(true));
    expect(draw.overridden).toEqual([12]);
    expect(draw.teams[4]!.months).toContain(12);
  });

  it("drops the blocks of the last teams first", () => {
    // Two teams, both block March. Team 2's block gives way, team 1's holds.
    const blocks = new Map([["p1", [3]], ["p3", [3]]]);
    const draw = assignMonths(people(4), blocks, false);
    expect(draw.teams[0]!.months).not.toContain(3);
    expect(draw.teams[1]!.months).toContain(3);
    expect(draw.overridden).toEqual([3]);
  });

  it("spreads a team's months instead of bunching them after a block", () => {
    // Live test: five people, place 3 blocks January, February and December. The search used to hand
    // team 2 August to November in a row; two in a row is the most the blocks force.
    const draw = assignMonths(people(5), new Map([["p3", [1, 2, 12]]]), true);
    const longestRun = (months: number[]) =>
      months.reduce((acc, m, i) => {
        const run = i > 0 && months[i - 1] === m - 1 ? acc.run + 1 : 1;
        return { run, max: Math.max(acc.max, run) };
      }, { run: 0, max: 0 }).max;
    const pairs = (months: number[]) => months.filter((m, i) => i > 0 && months[i - 1] === m - 1).length;
    expect(draw.teams.map((t) => t.months.length)).toEqual([6, 6]);
    for (const m of [1, 2, 12]) expect(draw.teams[1]!.months).not.toContain(m);
    expect(Math.max(...draw.teams.map((t) => longestRun(t.months)))).toBe(2);
    expect(draw.teams.reduce((sum, t) => sum + pairs(t.months), 0)).toBe(3); // the fewest back-to-back months possible
    expect(draw.overridden).toEqual([]);
  });

  it("ignores December blocks when December is not drawn", () => {
    const blocks = new Map(people(10).map((p) => [p, [12]]));
    expect(assignMonths(people(10), blocks, false)).toEqual(assignMonths(people(10), none, false));
  });

  it("gives the same result for the same input", () => {
    const blocks = new Map([["p1", [1, 2, 3]], ["p4", [5, 6]], ["p9", [12, 11, 10]]]);
    expect(assignMonths(people(13), blocks, true)).toEqual(assignMonths(people(13), new Map(blocks), true));
  });

  it("finds an assignment within a moment even when it must give up blocks", () => {
    const blocks = new Map(people(24).map((p, i) => [p, [1 + (i % 12), 1 + ((i + 1) % 12), 1 + ((i + 2) % 12)]]));
    const started = performance.now();
    const draw = assignMonths(people(24), blocks, true);
    expect(performance.now() - started).toBeLessThan(500);
    expect(monthsOf(draw)).toEqual(drawnMonths(true));
  });
});
