import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseRoute } from "../src/web/lib/routes.js";
import { StartPage } from "../src/web/views/Start.js";
import { expect, it } from "vitest";
import { bingoProgress } from "../src/shared/bingo.js";

it("counts rows, columns and diagonals without double counting stamps", () => {
  const filled = (indexes: number[]) => Object.fromEntries(indexes.map(i => [i, "🦆"]));
  expect(bingoProgress(filled([0, 6, 12, 18]))).toEqual({ marked: 4, lines: [] });
  expect(bingoProgress(filled([0, 6, 12, 18, 24, 4, 8, 16, 20]))).toEqual({ marked: 9, lines: [[0, 6, 12, 18, 24], [4, 8, 12, 16, 20]] });
  expect(bingoProgress(filled(Array.from({ length: 25 }, (_, i) => i))).lines).toHaveLength(12);
});
it("offers an independent start page entry", () => {
  expect(renderToStaticMarkup(createElement(StartPage))).toContain('href="/bingo"');
  expect(parseRoute("/bingo")).toEqual({ page: "bingo" });
});
it("shows a private draft and disables publishing until full", async () => {
  const { BingoBoard } = await import("../src/web/views/Bingo.js");
  const html = renderToStaticMarkup(createElement(BingoBoard, { year: 2027, data: { owner: "u", mine: null, others: [] } }));
  expect(html.match(/<textarea/g)).toHaveLength(25);
  expect(html).toContain("Privater Entwurf");
  expect(html).toMatch(/<button[^>]*disabled[^>]*>Veröffentlichen/);
});
it("offers stamps only for my published card, comparisons are read-only", async () => {
  const { BingoBoard } = await import("../src/web/views/Bingo.js");
  const mine = { owner: "u", cells: Array<string>(25).fill("Ziel"), published: true, revision: 3, stamps: { 0: "🔥" } };
  const others = [{ ...mine, owner: "v", name: "Alex", stamps: { 0: "⭐", 1: "⭐", 2: "⭐", 3: "⭐", 4: "⭐" } }];
  const html = renderToStaticMarkup(createElement(BingoBoard, { year: 2027, data: { owner: "u", mine, others } }));
  expect(html).not.toContain("textarea");
  expect(html).toContain("🦆");
  expect(html).toContain("1/25");
  const comparison = html.split("<details")[1]!;
  expect(comparison).toContain("Alex");
  expect(comparison).toContain("5/25 · 1 Bingo");
  expect(comparison).not.toContain("button");
});
