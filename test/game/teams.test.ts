// Teams set or drawn in the lobby (docs-tech/specs/2026-12-22-teams-in-lobby-design.md).
import { describe, expect, it } from "vitest";
import { assignMonths } from "../../src/shared/game/months.js";
import { type Teams, drawTeams, fillTeams, formTeams, joinSmallest } from "../../src/shared/game/teams.js";

const people = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const first = (min: number) => min; // always the lowest number
const last = (_: number, max: number) => max - 1; // keeps a shuffle in order
const sizes = (teams: Teams) => {
  const count = new Map<number, number>();
  for (const team of teams.values()) count.set(team, (count.get(team) ?? 0) + 1);
  return [...count].sort((a, b) => a[0] - b[0]).map(([, n]) => n);
};

describe("drawTeams", () => {
  it("puts everyone in one team, in the sizes the dice would give, never more teams than months", () => {
    for (let size = 1; size <= 5; size++) {
      for (let n = 1; n <= 30; n++) {
        const teams = drawTeams(people(n), size, 12, last);
        expect([...teams.keys()].sort()).toEqual(people(n).sort());
        expect(sizes(teams)).toEqual(formTeams(people(n), size, 12).map((t) => t.length));
        expect(Math.max(...teams.values())).toBeLessThanOrEqual(12);
      }
    }
  });

  it("shuffles with the server's randomness", () => {
    expect([...drawTeams(people(4), 2, 12, last)]).toEqual([["p1", 1], ["p2", 1], ["p3", 2], ["p4", 2]]);
    expect([...drawTeams(people(4), 2, 12, first)]).not.toEqual([...drawTeams(people(4), 2, 12, last)]);
  });
});

describe("fillTeams at the start", () => {
  const two: Teams = new Map([["a", 1], ["b", 1], ["c", 2], ["d", 2], ["e", 2]]);

  it("changes nothing without teams (the dice form them) or when everyone has one", () => {
    expect(fillTeams([...two.keys(), "x"], new Map(), 2, 12, first)).toEqual(new Map());
    expect(fillTeams([...two.keys()], two, 2, 12, first)).toEqual(new Map());
  });

  it("puts a single person into the smallest team", () => {
    expect(fillTeams([...two.keys(), "x"], two, 2, 12, first)).toEqual(new Map([["x", 1]]));
  });

  it("lets enough people without a team form their own: one team set by hand must not swallow everyone", () => {
    const added = fillTeams(people(9), new Map([["p1", 1]]), 2, 12, last);
    expect(sizes(new Map([["p1", 1], ...added]))).toEqual([1, 2, 2, 2, 2]);
    expect(sizes(new Map([["p1", 1], ...fillTeams(people(10), new Map([["p1", 1]]), 2, 12, last)]))).toEqual([2, 2, 2, 2, 2]);
  });

  it("opens no more teams than months and uses free numbers", () => {
    const singles: Teams = new Map(people(10).map((p, i) => [p, i + 1]));
    const added = fillTeams(people(16), singles, 1, 11, last);
    expect(added.size).toBe(6);
    expect(sizes(new Map([...singles, ...added]))).toHaveLength(11);
    expect(fillTeams(["a", "b", "x", "y"], new Map([["a", 1], ["b", 3]]), 2, 12, last)).toEqual(new Map([["x", 2], ["y", 2]]));
  });
});

describe("joinSmallest", () => {
  it("draws between equally small teams", () => {
    const teams: Teams = new Map([["a", 1], ["b", 2], ["c", 2], ["d", 5]]);
    expect(joinSmallest(teams, first)).toBe(1);
    expect(joinSmallest(teams, last)).toBe(5);
  });
});

describe("assignMonths with set teams", () => {
  const none = new Map<string, number[]>();

  it("orders the teams by their best place and keeps uneven teams", () => {
    const draw = assignMonths(["c", "a", "d", "b", "e"], none, true, 2, new Map([["a", 1], ["b", 1], ["c", 4], ["d", 1], ["e", 4]]));
    expect(draw.teams.map((t) => t.members)).toEqual([["c", "e"], ["a", "d", "b"]]);
    expect(draw.teams.map((t) => t.months)).toEqual([[1, 3, 5, 7, 9, 11], [2, 4, 6, 8, 10, 12]]);
  });

  it("gives extra months to the last teams, keeps the first team's blocks longest, and marks the rest", () => {
    const teams: Teams = new Map([["a", 1], ["b", 1], ["c", 2], ["d", 2], ["e", 3], ["f", 3]]);
    expect(assignMonths(["e", "a", "c", "b", "d", "f"], none, false, 2, teams).teams.map((t) => t.months.length)).toEqual([3, 4, 4]);
    const december = new Map(["a", "c", "e"].map((p) => [p, [12]]));
    const draw = assignMonths(["e", "a", "c", "b", "d", "f"], december, true, 2, teams);
    expect(draw.teams[2]).toMatchObject({ members: ["c", "d"] });
    expect(draw.teams[2]!.months).toContain(12);
    expect(draw.overridden).toEqual([12]);
  });

  it("leaves out people without a place, and a team without any (game ended early)", () => {
    const draw = assignMonths(["a"], none, true, 2, new Map([["a", 1], ["b", 1], ["c", 2]]));
    expect(draw.teams.map((t) => t.members)).toEqual([["a"]]);
  });

  it("without teams gives the result of the dice, as before", () => {
    expect(assignMonths(people(7), none, true, 2, new Map())).toEqual(assignMonths(people(7), none, true, 2));
  });
});
