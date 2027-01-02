import { and, eq, ne } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import { z } from "zod";
import { oldestBingoYear, STAMPS } from "../shared/bingo.js";
import { bingoCellsSchema } from "../shared/contracts.js";
import { bingoCards as cards, users } from "./db/schema.js";

const base = { owner: z.uuid(), revision: z.int().min(0).max(2147483646) };
const change = z.discriminatedUnion("action", [
  z.strictObject({ ...base, action: z.literal("stamp"), index: z.int().min(0).max(24), emoji: z.enum(STAMPS).nullable() }),
  z.strictObject({ ...base, action: z.literal("publish"), confirmed: z.literal(true) }),
  z.strictObject({ ...base, action: z.literal("save"), cells: bingoCellsSchema }),
]);

export function registerBingo(app: FastifyInstance, db: NodePgDatabase, requireUser: preHandlerHookHandler, origin: string) {
  const options = { onRequest: app.rateLimit({ max: 180, timeWindow: "1 minute" }), preHandler: requireUser };
  const path = "/api/bingo/:year(^[0-9]{4}$)";
  type Route = { Params: { year: string } };
  app.get<Route>(path, options, async (req, reply) => {
    const year = Number(req.params.year);
    if (year < oldestBingoYear()) return reply.code(400).send({ error: "year" });
    const owner = req.user!.id;
    const [mine] = await db.select().from(cards).where(and(eq(cards.year, year), eq(cards.owner, owner)));
    const others = await db.select({ card: cards, name: users.displayName }).from(cards)
      .innerJoin(users, eq(users.id, cards.owner))
      .where(and(eq(cards.year, year), eq(cards.published, true), ne(cards.owner, owner)))
      .orderBy(users.displayName, cards.owner);
    return { owner, mine: mine ?? null, others: others.map(({ card, name }) => ({ ...card, name })) };
  });
  app.put<Route>(path, options, async (req, reply) => {
    if (req.headers.origin !== origin) return reply.code(403).send({ error: "origin" });
    const year = Number(req.params.year);
    const result = change.safeParse(req.body);
    if (year < oldestBingoYear() || !result.success) return reply.code(400).send({ error: "invalid" });
    const data = result.data;
    const { owner, revision } = data;
    if (owner !== req.user!.id) return reply.code(403).send({ error: "owner" });
    const match = and(eq(cards.year, year), eq(cards.owner, owner), eq(cards.revision, revision));
    const conflict = () => reply.code(409).send({ error: "conflict" });
    if (data.action === "save" && revision === 0) {
      const [created] = await db.insert(cards).values({ owner, year, cells: data.cells }).onConflictDoNothing().returning();
      return created ?? conflict();
    }
    const [card] = await db.select().from(cards).where(match);
    if (!card || card.published !== (data.action === "stamp")) return conflict();
    if (data.action === "publish" && card.cells.some(cell => !cell.trim())) return reply.code(422).send({ error: "incomplete" });
    const changes: Partial<typeof cards.$inferInsert> = {};
    if (data.action === "save") changes.cells = data.cells;
    if (data.action === "publish") changes.published = true;
    if (data.action === "stamp") {
      changes.stamps = card.stamps;
      if (data.emoji === null) delete changes.stamps[data.index];
      else changes.stamps[data.index] = data.emoji;
    }
    // The same version predicate on UPDATE protects even the gap after validation.
    const [saved] = await db.update(cards).set({ ...changes, revision: revision + 1 }).where(match).returning();
    return saved ?? conflict();
  });
}
