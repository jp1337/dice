export const FIRST_YEAR = 2027;
export const CELL_MAX = 120;
export type BingoCard = {
  owner: string;
  revision: number;
  cells: string[];
  published: boolean;
  stamps: Record<number, string>;
};
export type BingoYear = { owner: string; mine: BingoCard | null; others: (BingoCard & { name: string })[] };
export const STAMPS = ["🦆", "❤️", "⭐", "🐸", "🎉", "🔥", "✅"] as const;
// A whole calendar year plus 90 days, including leap years, independent of server timezone.
export function oldestBingoYear() {
  return Math.max(FIRST_YEAR, new Date(Date.now() - 90 * 86_400_000).getUTCFullYear());
}
const positions = [0, 1, 2, 3, 4];
const lines = [
  ...positions.map(y => positions.map(x => y * 5 + x)),
  ...positions.map(x => positions.map(y => y * 5 + x)),
  positions.map(i => i * 6),
  positions.map(i => 4 + i * 4),
];

export function bingoProgress(stamps: BingoCard["stamps"]) {
  return { marked: Object.keys(stamps).length, lines: lines.filter(line => line.every(i => stamps[i])) };
}
