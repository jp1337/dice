import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runCleanup } from "../src/server/cleanup.js";
import { SESSION_COOKIE } from "../src/server/auth.js";
import { runMigrations } from "../src/server/db/migrate.js";
import { makeApp, ownDatabase } from "./helpers.js";
import { makeUser, ORIGIN, type User } from "./ws.js";

const url = await ownDatabase();
describe.skipIf(!url)("yearly bingo", () => {
  const pool = new pg.Pool({ connectionString: url });
  let app: Awaited<ReturnType<typeof makeApp>>["app"];
  beforeAll(async () => {
    await runMigrations(pool);
    app = (await makeApp({}, url)).app;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });
  it("serves the bingo shell", async () => {
    expect((await app.inject({ url: "/bingo" })).statusCode).toBe(200);
  });
  const year = Math.max(2027, new Date().getUTCFullYear());
  const cells = Array.from({ length: 25 }, (_, i) => `Ziel ${i}`);
  function request(user?: User, payload?: object, y = year, origin = ORIGIN) {
    return app.inject({ method: payload ? "PUT" : "GET", url: `/api/bingo/${y}`,
      cookies: user ? { [SESSION_COOKIE]: user.token } : {}, headers: { origin }, payload });
  }
  const save = (user: User, revision = 0, texts = cells) => ({ action: "save", owner: user.id, revision, cells: texts });
  it("keeps drafts private per year and rejects concurrent overwrites", async () => {
    const user = await makeUser(pool);
    const other = await makeUser(pool);
    expect((await request()).statusCode).toBe(401);
    expect((await request(undefined, save(user))).statusCode).toBe(401);
    expect((await request(user, save(user), year, "https://example.net")).statusCode).toBe(403);
    expect((await request(other, save(user))).statusCode).toBe(403);
    expect((await request(user, save(user), 2026)).statusCode).toBe(400);
    expect((await request(user, save(user, 0, cells.slice(1)))).statusCode).toBe(400);
    for (const rev of [0, 1]) {
      const writes = await Promise.all([request(user, save(user, rev)), request(user, save(user, rev))]);
      expect(writes.map(r => r.statusCode).sort()).toEqual([200, 409]);
    }
    expect((await request(user)).json()).toMatchObject({ owner: user.id, mine: { revision: 2, cells, published: false }, others: [] });
    expect((await request(other)).json()).toEqual({ owner: other.id, mine: null, others: [] });
    expect((await request(user, undefined, year + 1)).json().mine).toBeNull();
  });

  it("publishes only a complete confirmed revision and locks text even for its owner", async () => {
    const user = await makeUser(pool);
    const other = await makeUser(pool);
    const publish = { action: "publish", owner: user.id, revision: 1, confirmed: true };
    await request(user, save(user, 0, [...cells.slice(1), "  "]));
    expect((await request(user, publish)).statusCode).toBe(422);
    await request(user, save(user, 1));
    expect((await request(user, publish)).statusCode).toBe(409);
    publish.revision++;
    expect((await request(user, { ...publish, confirmed: false })).statusCode).toBe(400);
    expect((await request(other, publish)).statusCode).toBe(403);
    expect((await request(user, publish)).json()).toMatchObject({ published: true, revision: 3 });
    expect((await request(user, save(user, 3, cells.toReversed()))).statusCode).toBe(409);
    expect((await request(other)).json().others).toContainEqual(expect.objectContaining({ name: user.name, cells, published: true }));
  });


  it("only lets the owner set, replace and remove valid stamps after publishing", async () => {
    const user = await makeUser(pool);
    const other = await makeUser(pool);
    const stamp = { action: "stamp", owner: user.id, revision: 1, index: 24, emoji: "🦆" };
    await request(user, save(user));
    expect((await request(user, stamp)).statusCode).toBe(409);
    await request(user, { action: "publish", owner: user.id, revision: 1, confirmed: true });
    stamp.revision++;
    expect((await request(other, stamp)).statusCode).toBe(403);
    expect((await request(user, { ...stamp, index: 25 })).statusCode).toBe(400);
    expect((await request(user, { ...stamp, emoji: "x" })).statusCode).toBe(400);
    for (const emoji of ["🦆", "❤️", "⭐", "🐸", "🎉", "🔥", "✅", null]) {
      expect((await request(user, { ...stamp, emoji })).json().stamps).toEqual(emoji ? { 24: emoji } : {});
      expect((await request(user, stamp)).statusCode).toBe(409);
      stamp.revision++;
    }
  });


  it("accepts an empty draft cell but refuses text nobody could see", async () => {
    const user = await makeUser(pool);
    // Whitespace alone is an empty cell: the draft keeps 25 slots while it is filled in.
    const first = await request(user, save(user, 0, [...cells.slice(1), "  "]));
    expect(first.json()).toMatchObject({ revision: 1, cells: [...cells.slice(1), ""] });
    for (const bad of ["\u200b", "a\u0000b", "x".repeat(121)]) {
      expect((await request(user, save(user, 1, [...cells.slice(1), bad]))).statusCode, bad).toBe(400);
    }
    expect((await request(user, save(user, 1))).json()).toMatchObject({ revision: 2, cells });
  });

  it("keeps inactive owners and cards through 90 full days after New Year", async () => {
    const user = await makeUser(pool);
    await request(user, save(user));
    await pool.query("delete from sessions where user_id = $1", [user.id]);
    await pool.query("update users set last_login_at = now() - interval '1 year' where id = $1", [user.id]);
    const expiry = Date.UTC(year + 1, 0, 1 + 90);
    const count = async () => (await pool.query("select id from users where id = $1", [user.id])).rowCount;
    try {
      vi.setSystemTime(expiry - 1);
      await runCleanup(pool, 1);
      expect(await count()).toBe(1);
      vi.setSystemTime(expiry);
      await runCleanup(pool, 1);
      expect(await count()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

});
