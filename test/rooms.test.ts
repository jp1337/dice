// Rooms, lobby and the room WebSocket (spec 4.2, 4.9, 4.10, 7, 13) against a real PostgreSQL and a listening server.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo, Socket as NetSocket } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SHUTDOWN_GRACE_MS } from "../src/server/app.js";
import { SESSION_COOKIE } from "../src/server/auth.js";
import { parseConfig } from "../src/server/config.js";
import { runMigrations } from "../src/server/db/migrate.js";
import { runCleanup } from "../src/server/cleanup.js";
import { CommandError } from "../src/server/game-commands.js";
import { GUEST_CONNECTS_PER_MINUTE, MAX_SOCKETS_PER_USER, MAX_STRIKES, MESSAGE_BURST, type Member, NICKNAME_LIMIT_PER_MINUTE, checkSettingsChange, mergeSettings, roomView } from "../src/server/rooms.js";
import { GIFTS_SIX_MESSAGE, type GameEvent, MAX_CLIENT_MESSAGE_BYTES, MONTHS_SIX_MESSAGE, NICKNAME_MAX, type RoomView, defaultSettings } from "../src/shared/contracts.js";
import { assignMonths } from "../src/shared/game/months.js";
import { initialGameState } from "../src/shared/game/reduce.js";
import { baseEnv, makeApp, ownDatabase } from "./helpers.js";
import { Client, HOST_ID, ORIGIN, type User, env, makeUser as makeUserIn, newDiscordId, until } from "./ws.js";

const dbUrl = await ownDatabase();

type App = Awaited<ReturnType<typeof makeApp>>["app"];

let ip = 0;
const nextIp = () => `10.2.${(++ip >> 8) & 255}.${ip & 255}`;

describe("guest view (spec 4.8)", () => {
  it("shows only players and placed people, no avatars, Discord names or moderation", () => {
    const config = parseConfig({ ...baseEnv, ...env });
    const member = (userId: string, participation: "player" | "spectator", discordId: string | null): Member => ({
      userId,
      discordId,
      username: `user-${userId}`,
      displayName: `Name ${userId}`,
      nickname: null,
      avatarHash: "a".repeat(32),
      isSimulated: false,
      participation,
      isCohost: false,
      blockedMonths: [],
      team: null,
    });
    const history: GameEvent[] = [
      { seq: 1, type: "participation_changed", actorUserId: "h", payload: { userId: "s", participation: "spectator" }, createdAt: "2026-12-01T18:00:00.000Z" },
    ];
    const room: Parameters<typeof roomView>[0] = {
      id: "r",
      slug: "secret-slug",
      name: "Feier",
      isTest: false,
      settings: defaultSettings,
      isPublic: true,
      members: new Map([
        ["h", member("h", "spectator", HOST_ID)],
        ["p", member("p", "player", newDiscordId())],
        ["s", member("s", "spectator", newDiscordId())],
      ]),
      sockets: new Map(),
      guests: new Set([{}, {}] as never[]),
      events: history,
      game: { ...initialGameState(), history },
    };
    const view = roomView(room, "guest", config);
    expect(view.room).toMatchObject({ slug: "secret-slug", isPublic: true }); // guests came through the room link
    expect(view.members.map((m) => m.userId)).toEqual(["p"]);
    expect(view.members[0]).toMatchObject({ avatarUrl: null, displayName: "Name p" });
    expect(view.members[0]).not.toHaveProperty("discordName");
    // Exactly what the privacy notice tells guests they see (legal.ts "Wer was sieht").
    expect(Object.keys(view.members[0]!).sort()).toEqual(["avatarUrl", "connected", "displayName", "isCohost", "isHost", "isSimulated", "participation", "team", "userId"]);
    const notice = readFileSync(new URL("../src/server/legal.ts", import.meta.url), "utf8");
    expect(notice).toContain("Anzeigename, Rolle und Verbindungsstatus");
    expect(notice).toContain("zufällige interne Kennung");
    expect(notice).toContain("In welchem Team du bist, sehen alle im Raum");
    expect(view.game.history).toEqual([]);
    expect(view.room).not.toHaveProperty("guestCount");
    const host = roomView(room, "host", config);
    expect(host.members).toHaveLength(3);
    expect(host.game.history).toHaveLength(1);
    expect(host.room.guestCount).toBe(2);
  });
});

describe("same names (spec: nicknames)", () => {
  it("tells equal names apart by join order, the same for every audience", () => {
    const config = parseConfig({ ...baseEnv, ...env });
    const member = (userId: string, displayName: string, nickname: string | null, participation: "player" | "spectator" = "player"): Member => ({
      userId,
      discordId: newDiscordId(),
      username: `user-${userId}`,
      displayName,
      nickname,
      avatarHash: null,
      isSimulated: false,
      participation,
      isCohost: false,
      blockedMonths: [],
      team: null,
    });
    const room: Parameters<typeof roomView>[0] = {
      id: "r",
      slug: "slug",
      name: "Feier",
      isTest: false,
      settings: defaultSettings,
      isPublic: true,
      members: new Map([
        ["a", member("a", "Anna", null, "spectator")],
        ["b", member("b", "Bea", "anna")], // a nickname equal to an earlier Discord name
        ["c", member("c", "Anna (2)", null)], // a real name that looks like a suffix
        ["d", member("d", "Bob", null)],
      ]),
      sockets: new Map(),
      guests: new Set(),
      events: [],
      game: initialGameState(),
    };
    const names = (audience: "host" | "guest") => Object.fromEntries(roomView(room, audience, config).members.map((m) => [m.userId, m.displayName]));
    expect(names("host")).toEqual({ a: "Anna", b: "anna (3)", c: "Anna (2)", d: "Bob" });
    expect(names("guest")).toEqual({ b: "anna (3)", c: "Anna (2)", d: "Bob" }); // the hidden first Anna still counts
  });
});

describe("month draw view (docs-tech/specs/2026-12-21-month-draw-design.md)", () => {
  const config = parseConfig({ ...baseEnv, ...env });
  const member = (userId: string, participation: "player" | "spectator", blockedMonths: number[]): Member => ({
    userId,
    discordId: newDiscordId(),
    username: `user-${userId}`,
    displayName: `Name ${userId}`,
    nickname: null,
    avatarHash: null,
    isSimulated: false,
    participation,
    isCohost: false,
    blockedMonths,
    team: null,
  });
  const roomWith = (settings: Partial<typeof defaultSettings>, status: "lobby" | "finished"): Parameters<typeof roomView>[0] => ({
    id: "r",
    slug: "s",
    name: "Monate",
    isTest: false,
    settings: { ...defaultSettings, ...settings },
    isPublic: true,
    members: new Map([
      ["a", member("a", "player", [1, 12])],
      ["b", member("b", "player", [12])],
      ["c", member("c", "player", [])],
      ["d", member("d", "player", [6])],
      ["x", member("x", "spectator", [12])],
    ]),
    sockets: new Map(),
    guests: new Set(),
    events: [],
    game: { ...initialGameState(), status, giftOrder: status === "finished" ? ["c", "a", "d", "b"] : [] },
  });

  it("filters private blocks before the limit and assigns only the active months", () => {
    const room = roomWith({ draw: "months", activeMonths: [6, 12], maxBlockedMonths: 1 }, "finished");
    const view = roomView(room, "guest", config);
    expect(view.room.blockedCounts).toEqual([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 3]);
    expect(view.monthDraw?.teams.map((team) => team.months)).toEqual([[6], [12]]);
    expect(view.monthDraw?.overridden).toEqual([12]);
    expect(JSON.stringify(view)).not.toContain("blockedMonths");
  });

  it("counts everyone's blocks per month, without names, whatever their participation", () => {
    const room = roomWith({ draw: "months" }, "lobby");
    const view = roomView(room, "host", config);
    expect(view.room.blockedCounts).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 3]);
    // Switching someone to spectator must not reveal their months through a change in the counts.
    room.members.get("b")!.participation = "spectator";
    expect(roomView(room, "host", config).room.blockedCounts).toEqual(view.room.blockedCounts);
    expect(JSON.stringify(view)).not.toContain("blockedMonths");
    expect(view.monthDraw).toBeNull();
  });

  it("carries the finished draw from the order of sixes and the blocks", () => {
    const room = roomWith({ draw: "months", activeMonths: defaultSettings.activeMonths.slice(0, 11) }, "finished");
    const blocks = new Map([...room.members].map(([id, m]) => [id, m.blockedMonths.filter((month) => month !== 12)])); // December not drawn
    expect(roomView(room, "guest", config).monthDraw).toEqual(assignMonths(["c", "a", "d", "b"], blocks, false));
    expect(roomView(room, "member", config).monthDraw?.teams.map((t) => t.members)).toEqual([["c", "a"], ["d", "b"]]);
  });

  it("builds teams of the room's size", () => {
    const room = roomWith({ draw: "months", teamSize: 4 }, "finished");
    expect(roomView(room, "host", config).monthDraw?.teams).toHaveLength(1);
    const single = roomWith({ draw: "months", teamSize: 1 }, "finished");
    expect(roomView(single, "host", config).monthDraw?.teams).toHaveLength(4);
  });

  it("uses the teams set in the lobby, for everyone to see", () => {
    const room = roomWith({ draw: "months" }, "finished");
    for (const [id, team] of [["a", 1], ["b", 1], ["c", 2], ["d", 2]] as const) room.members.get(id)!.team = team;
    const view = roomView(room, "guest", config);
    expect(view.monthDraw?.teams.map((t) => t.members)).toEqual([["c", "d"], ["a", "b"]]);
    expect(view.members.map((m) => m.team)).toEqual([1, 1, 2, 2]);
  });

  it("computes the draw once per game state, not once per audience", () => {
    const room = roomWith({ draw: "months" }, "finished");
    const draws = (["host", "moderator", "member", "guest"] as const).map((audience) => roomView(room, audience, config).monthDraw);
    for (const draw of draws) expect(draw).toBe(draws[0]);
    room.game = { ...room.game, giftOrder: ["a", "b", "c", "d"] }; // a new state (undo, a new roll) is a new draw
    expect(roomView(room, "host", config).monthDraw).not.toBe(draws[0]);
  });

  it("swaps the six text with the draw on the server, only while it is the other draw's default", () => {
    expect(mergeSettings(defaultSettings, { draw: "months" })).toMatchObject({ draw: "months", sixMessage: MONTHS_SIX_MESSAGE });
    expect(mergeSettings({ ...defaultSettings, draw: "months", sixMessage: MONTHS_SIX_MESSAGE }, { draw: "gifts" })).toMatchObject({ sixMessage: GIFTS_SIX_MESSAGE });
    // Another host saved an own text a moment ago: a stale switch must not overwrite it.
    expect(mergeSettings({ ...defaultSettings, sixMessage: "Juhu, {name}!" }, { draw: "months" }).sixMessage).toBe("Juhu, {name}!");
    expect(mergeSettings(defaultSettings, { draw: "months", sixMessage: "Eigen" }).sixMessage).toBe("Eigen");
    expect(mergeSettings(defaultSettings, { draw: "gifts" }).sixMessage).toBe(GIFTS_SIX_MESSAGE);
  });

  it("has no draw in a gift room", () => {
    expect(roomView(roomWith({}, "finished"), "host", config).monthDraw).toBeNull();
  });
});

describe("settings during a game (spec 4.6, 4.11)", () => {
  it("allows only switching reactions outside the lobby", () => {
    expect(() => checkSettingsChange("running", { reactions: false })).not.toThrow();
    expect(() => checkSettingsChange("finished", { reactions: true })).not.toThrow();
    expect(() => checkSettingsChange("running", { reactions: false, bonusChains: false })).toThrow(CommandError);
    expect(() => checkSettingsChange("running", { sixMessage: "x" })).toThrow(CommandError);
    expect(() => checkSettingsChange("lobby", { sixMessage: "x", bonusChains: false, lastPlayer: "auto" })).not.toThrow();
  });
});

describe.skipIf(!dbUrl)("rooms with PostgreSQL", () => {
  let pool: pg.Pool;
  let app: App;
  let logs: Record<string, unknown>[];
  let port: number;
  const clients: Client[] = [];

  const makeUser = (discordId?: string, name?: string, sessionLifetime?: string) => makeUserIn(pool, discordId, name, sessionLifetime);

  const cookies = (user: User) => ({ [SESSION_COOKIE]: user.token });

  async function createRoom(user: User, body: unknown = { name: "Jahresabschluss", isTest: false }, target: App = app) {
    return target.inject({ method: "POST", url: "/api/rooms", cookies: cookies(user), headers: { origin: ORIGIN }, payload: body as object, remoteAddress: nextIp() });
  }

  async function newRoom(host: User, target: App = app) {
    const res = await createRoom(host, undefined, target);
    expect(res.statusCode).toBe(201);
    return res.json().slug as string;
  }

  function open(slug: string, user: User, targetPort = port) {
    const client = Client.open(targetPort, `/ws/rooms/${slug}`, user);
    clients.push(client);
    return client;
  }

  async function connect(slug: string, user: User, targetPort = port) {
    const client = open(slug, user, targetPort);
    await until(() => client.state);
    return client;
  }

  const roomIdOf = async (slug: string) => (await pool.query("select id from rooms where slug = $1", [slug])).rows[0]?.id as string | undefined;

  // The status of an upgrade request that is refused before the upgrade (101 if it was accepted).
  function upgrade(path: string, headers: Record<string, string>, targetPort = port) {
    return new Promise<{ status: number; socket?: NetSocket }>((resolve, reject) => {
      const req = httpRequest({
        host: "127.0.0.1",
        port: targetPort,
        path,
        headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": randomBytes(16).toString("base64"), ...headers },
      });
      req.on("response", (res) => {
        res.resume();
        resolve({ status: res.statusCode! });
      });
      req.on("upgrade", (_res, socket) => resolve({ status: 101, socket }));
      req.on("error", reject);
      req.end();
    });
  }

  const eventsOf = async (slug: string) =>
    (await pool.query("select e.seq, e.type, e.payload from game_events e join rooms r on r.id = e.room_id where r.slug = $1 order by e.seq", [slug])).rows;

  let host: User;
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: dbUrl });
    await runMigrations(pool);
    ({ app, logs } = await makeApp(env, dbUrl, { pingIntervalMs: 200 }));
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as AddressInfo).port;
    host = await makeUser(HOST_ID, "Henrike");
  });
  afterAll(async () => {
    for (const c of clients) c.ws.close();
    await app.close();
    await pool.end();
  });

  describe("HTTP", () => {
    it("lets only hosts create rooms, with an unguessable slug, the creator as spectator", async () => {
      const user = await makeUser();
      expect((await createRoom(user)).statusCode).toBe(403);
      expect((await app.inject({ method: "POST", url: "/api/rooms", headers: { origin: ORIGIN }, payload: {} })).statusCode).toBe(401);
      const crossSite = await app.inject({ method: "POST", url: "/api/rooms", cookies: cookies(host), headers: { origin: "https://evil.example" }, payload: { name: "x", isTest: false } });
      expect(crossSite.statusCode).toBe(403);
      for (const body of [{ name: "", isTest: false }, { name: "x" }, { name: "x".repeat(61), isTest: false }, { name: "x", isTest: false, extra: 1 }]) {
        expect((await createRoom(host, body)).statusCode).toBe(400);
      }

      const res = await createRoom(host, { name: "  Probe  ", isTest: true });
      expect(res.statusCode).toBe(201);
      expect(res.headers["cache-control"]).toBe("no-store");
      const { slug } = res.json();
      expect(slug).toMatch(/^[\w-]{22}$/); // 128 bit
      expect(await newRoom(host)).not.toBe(slug);
      const { rows } = await pool.query(
        "select r.name, r.is_test, r.settings, r.is_public, m.user_id, m.participation, m.is_cohost from rooms r join room_members m on m.room_id = r.id where r.slug = $1",
        [slug],
      );
      expect(rows).toEqual([{ name: "Probe", is_test: true, settings: defaultSettings, is_public: true, user_id: host.id, participation: "spectator", is_cohost: false }]);

      const summary = await app.inject({ url: `/api/rooms/${slug}`, cookies: cookies(user) });
      expect(summary.json()).toEqual({ slug, name: "Probe", isTest: true, status: "lobby", isPublic: true });
      expect((await app.inject({ url: "/api/rooms/unknown", cookies: cookies(user) })).statusCode).toBe(404);
    });

    it("answers a room without a session only while it is public, else like an unknown room (spec 4.8)", async () => {
      const slug = await newRoom(host);
      const anonymous = (url: string) => app.inject({ url, remoteAddress: nextIp() });
      const summary = await anonymous(`/api/rooms/${slug}`);
      expect(summary.statusCode).toBe(200);
      expect(summary.json()).toEqual({ slug, name: "Jahresabschluss", isTest: false, status: "lobby", isPublic: true });
      await pool.query("update rooms set is_public = false where slug = $1", [slug]);
      expect((await anonymous(`/api/rooms/${slug}`)).statusCode).toBe(401);
      expect((await anonymous(`/api/rooms/${randomBytes(16).toString("base64url")}`)).statusCode).toBe(401);
      expect((await app.inject({ url: `/api/rooms/${slug}`, cookies: cookies(await makeUser()) })).statusCode).toBe(200); // members always
    });

    it("limits room lookups without a session per IP, never members", async () => {
      const { app: limited } = await makeApp(env, dbUrl);
      try {
        const slug = await newRoom(host, limited);
        const get = (user?: User) => limited.inject({ url: `/api/rooms/${slug}`, ...(user && { cookies: cookies(user) }), remoteAddress: "192.0.2.9" });
        for (let i = 0; i < GUEST_CONNECTS_PER_MINUTE; i++) expect((await get()).statusCode).toBe(200);
        expect((await get()).statusCode).toBe(429);
        expect((await get(host)).statusCode).toBe(200);
      } finally {
        await limited.close();
      }
    });

    it("limits room creation per IP", async () => {
      const { app: limited } = await makeApp(env, dbUrl);
      try {
        const create = () => limited.inject({ method: "POST", url: "/api/rooms", cookies: cookies(host), headers: { origin: ORIGIN }, payload: { name: "x", isTest: false }, remoteAddress: "192.0.2.7" });
        for (let i = 0; i < 10; i++) expect((await create()).statusCode).toBe(201);
        expect((await create()).statusCode).toBe(429);
      } finally {
        await limited.close();
      }
    });

    it("serves the app shell for /r/:slug without a session and without room data", async () => {
      const shell = (await app.inject({ url: "/" })).body;
      const slugs = [await newRoom(host), await newRoom(host), randomBytes(16).toString("base64url")]; // the last one does not exist
      for (const slug of slugs) {
        expect(slug).toMatch(/^[A-Za-z0-9_-]{16,64}$/); // what SPA_ROUTES accepts
        const res = await app.inject({ url: `/r/${slug}` });
        expect(res.statusCode).toBe(200);
        expect(res.body).toBe(shell);
        expect(res.body).not.toContain("Jahresabschluss");
      }
    });

    it("validates and resets nicknames (spec 4.10)", async () => {
      const user = await makeUser(undefined, "Max");
      const patch = (nickname: unknown, origin = ORIGIN) =>
        app.inject({ method: "PATCH", url: "/api/me", cookies: cookies(user), headers: { origin }, payload: { nickname }, remoteAddress: nextIp() });
      for (const bad of ["", "   ", "x".repeat(NICKNAME_MAX + 1), "a\u0000b", "a\nb", "\u202Eevil", "a\u200Bb", "\u3164", 5]) {
        expect((await patch(bad)).statusCode, JSON.stringify(bad)).toBe(400);
      }
      expect((await patch("Kapitän", "https://evil.example")).statusCode).toBe(403);
      expect((await app.inject({ method: "PATCH", url: "/api/me", headers: { origin: ORIGIN }, payload: { nickname: "x" } })).statusCode).toBe(401);
      const me = async () => (await app.inject({ url: "/api/me", cookies: cookies(user) })).json().displayName;
      const own = async () => (await app.inject({ url: "/api/me", cookies: cookies(user) })).json().nickname;
      expect(await own()).toBeNull();
      expect((await patch(`  ${"k".repeat(NICKNAME_MAX)}  `)).statusCode).toBe(204);
      expect(await me()).toBe("k".repeat(NICKNAME_MAX));
      expect((await patch("Kapitän 🎉")).statusCode).toBe(204);
      expect(await me()).toBe("Kapitän 🎉");
      expect(await own()).toBe("Kapitän 🎉");
      expect((await patch(null)).statusCode).toBe(204);
      expect(await me()).toBe("Max");
      expect(await own()).toBeNull();
    });

    it("refuses a nickname someone in a shared room already shows, whatever the case", async () => {
      const slug = await newRoom(host);
      const [{ id: roomId }] = (await pool.query("select id from rooms where slug = $1", [slug])).rows;
      const anna = await makeUser(undefined, "Anna");
      const max = await makeUser(undefined, "Max");
      const stranger = await makeUser(undefined, "Fremd"); // in no room with Max
      await pool.query("insert into room_members (room_id, user_id, participation) select $1, unnest($2::uuid[]), 'player'", [roomId, [anna.id, max.id]]);
      const patch = (user: typeof max, nickname: string | null) =>
        app.inject({ method: "PATCH", url: "/api/me", cookies: cookies(user), headers: { origin: ORIGIN }, payload: { nickname }, remoteAddress: nextIp() });
      expect((await patch(max, "anna")).statusCode).toBe(409); // Anna's Discord name
      expect((await patch(anna, "Weihnachtself")).statusCode).toBe(204);
      expect((await patch(max, "WEIHNACHTSELF")).statusCode).toBe(409); // Anna's nickname now
      expect((await patch(max, "Anna")).statusCode).toBe(204); // free again: Anna shows her nickname
      expect((await patch(stranger, "Weihnachtself")).statusCode).toBe(204); // no shared room
      expect((await patch(max, null)).statusCode).toBe(204);
    });
  });

  describe("WebSocket access", () => {
    it("refuses the upgrade without a session (unless public), with a foreign Origin and for an unknown room", async () => {
      const slug = await newRoom(host);
      const user = await makeUser();
      const cookie = `${SESSION_COOKIE}=${user.token}`;
      const guest = await upgrade(`/ws/rooms/${await newRoom(host)}`, { origin: ORIGIN });
      expect(guest.status).toBe(101); // new rooms are public
      guest.socket?.destroy();
      await pool.query("update rooms set is_public = false where slug = $1", [slug]); // not in memory yet
      expect((await upgrade(`/ws/rooms/${slug}`, { origin: ORIGIN })).status).toBe(401);
      expect((await upgrade("/ws/rooms/unknown", { origin: ORIGIN })).status).toBe(401);
      expect((await upgrade(`/ws/rooms/${slug}`, { origin: ORIGIN, cookie: `${SESSION_COOKIE}=forged` })).status).toBe(401);
      expect((await upgrade(`/ws/rooms/${slug}`, { cookie, origin: "https://evil.example" })).status).toBe(403);
      expect((await upgrade(`/ws/rooms/${slug}`, { cookie })).status).toBe(403);
      expect((await upgrade("/ws/rooms/unknown", { cookie, origin: ORIGIN })).status).toBe(404);
      const { rows } = await pool.query("select 1 from room_members where user_id = $1", [user.id]);
      expect(rows).toEqual([]);
    });
  });

  describe("lobby", () => {
    it("sends the same state to three clients; joiners are players, the creator a spectator", async () => {
      const slug = await newRoom(host);
      const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
      const ca = await connect(slug, a);
      const cb = await connect(slug, b);
      const cc = await connect(slug, c);
      for (const client of [ca, cb, cc]) await until(() => expect(client.state.members.filter((m) => m.connected)).toHaveLength(3));
      const strip = (view: RoomView) => ({ ...view, viewer: null });
      expect(strip(ca.state)).toEqual(strip(cb.state));
      expect(strip(cb.state)).toEqual(strip(cc.state));
      expect(ca.state.members.map((m) => [m.userId, m.participation, m.connected])).toEqual([
        [host.id, "spectator", false],
        [a.id, "player", true],
        [b.id, "player", true],
        [c.id, "player", true],
      ]);
      expect(cb.state.viewer).toEqual({ kind: "member", userId: b.id, isHost: false, canModerate: false, blockedMonths: [] });
      expect(cb.state.room).toMatchObject({ slug, name: "Jahresabschluss", status: "lobby", isPublic: true });
      expect(cb.member(a.id)).toMatchObject({ displayName: "Erika", avatarUrl: `/avatars/${a.id}/${"b".repeat(32)}`, isHost: false });
      expect(cb.member(host.id)?.isHost).toBe(true);
      const { rows } = await pool.query("select count(*)::int as n from room_members m join rooms r on r.id = m.room_id where r.slug = $1", [slug]);
      expect(rows[0].n).toBe(4);
    });

    it("tracks presence across two tabs", async () => {
      const slug = await newRoom(host);
      const watcher = await connect(slug, await makeUser());
      const user = await makeUser();
      const tab1 = await connect(slug, user);
      const tab2 = await connect(slug, user);
      await until(() => expect(watcher.member(user.id)?.connected).toBe(true));
      await tab1.close();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(watcher.member(user.id)?.connected).toBe(true);
      expect(tab2.member(user.id)?.connected).toBe(true);
      await tab2.close();
      await until(() => expect(watcher.member(user.id)?.connected).toBe(false));
      expect(watcher.state.members.filter((m) => m.userId === user.id)).toHaveLength(1);
    });

    it("keeps participation and co-host across a reconnect (spec 4.9)", async () => {
      const slug = await newRoom(host);
      const ch = await connect(slug, host);
      const user = await makeUser();
      let cu = await connect(slug, user);
      ch.send({ type: "set_cohost", userId: user.id, isCohost: true });
      cu.send({ type: "set_participation", userId: user.id, participation: "spectator" });
      await until(() => expect(cu.member(user.id)).toMatchObject({ isCohost: true, participation: "spectator" }));
      await cu.close();
      await until(() => expect(ch.member(user.id)?.connected).toBe(false));
      cu = await connect(slug, user);
      expect(cu.member(user.id)).toMatchObject({ isCohost: true, participation: "spectator", connected: true });
      expect(cu.state.viewer).toEqual({ kind: "member", userId: user.id, isHost: false, canModerate: true, blockedMonths: [] });
    });

    it("makes a latecomer to a running game a spectator and allows only reactions to change outside the lobby", async () => {
      const slug = await newRoom(host);
      const player = await makeUser();
      await connect(slug, player).then((c) => c.close());
      await until(async () => expect(app.live.roomIds()).not.toContain(await roomIdOf(slug)));
      await pool.query(
        "insert into game_events (room_id, seq, type, actor_user_id, payload) select id, 1, 'game_started', $2, $3 from rooms where slug = $1",
        [slug, host.id, { order: [player.id] }],
      );
      const ch = await connect(slug, host);
      const late = await makeUser();
      const cl = await connect(slug, late);
      expect(cl.state.room.status).toBe("running");
      expect(cl.member(late.id)?.participation).toBe("spectator");
      cl.send({ type: "set_participation", userId: late.id, participation: "player" });
      ch.send({ type: "set_participation", userId: late.id, participation: "player" });
      ch.send({ type: "update_settings", settings: { bonusChains: false } });
      ch.send({ type: "update_settings", settings: { reactions: false } });
      await until(() => expect(cl.state.room.settings.reactions).toBe(false));
      expect(cl.errors).toEqual(["not_in_lobby"]);
      expect(ch.errors).toEqual(["not_in_lobby", "not_in_lobby"]);
      expect(cl.state.room.settings.bonusChains).toBe(true);
      expect(cl.member(late.id)?.participation).toBe("spectator");
    });

    it("lets everyone switch only themselves; hosts and co-hosts switch anyone", async () => {
      const slug = await newRoom(host);
      const ch = await connect(slug, host);
      const [u1, u2] = [await makeUser(), await makeUser()];
      const c1 = await connect(slug, u1);
      const c2 = await connect(slug, u2);

      c1.send({ type: "set_participation", userId: u1.id, participation: "spectator" });
      await until(() => expect(c2.member(u1.id)?.participation).toBe("spectator"));
      c1.send({ type: "set_participation", userId: u2.id, participation: "spectator" });
      await until(() => expect(c1.errors).toEqual(["forbidden"]));
      expect(c2.member(u2.id)?.participation).toBe("player");

      ch.send({ type: "set_participation", userId: u2.id, participation: "spectator" });
      await until(() => expect(c2.member(u2.id)?.participation).toBe("spectator"));
      ch.send({ type: "set_participation", userId: crypto.randomUUID(), participation: "player" });
      await until(() => expect(ch.errors).toEqual(["unknown_member"]));

      expect(await eventsOf(slug)).toEqual([
        { seq: 1, type: "participation_changed", payload: { userId: u1.id, participation: "spectator" } },
        { seq: 2, type: "participation_changed", payload: { userId: u2.id, participation: "spectator" } },
      ]);
      const { rows } = await pool.query("select user_id, participation from room_members where user_id = any($1)", [[u1.id, u2.id]]);
      expect(rows.every((r) => r.participation === "spectator")).toBe(true);
    });

    it("gives co-hosts the host tools except appointing co-hosts", async () => {
      const slug = await newRoom(host);
      const ch = await connect(slug, host);
      const [co, other] = [await makeUser(), await makeUser()];
      const cco = await connect(slug, co);
      const cother = await connect(slug, other);

      for (const message of [
        { type: "update_settings", settings: { reactions: false } },
        { type: "set_cohost", userId: other.id, isCohost: true },
        { type: "reset_nickname", userId: co.id },
      ]) {
        cother.send(message);
      }
      await until(() => expect(cother.errors).toEqual(["forbidden", "forbidden", "forbidden"]));

      ch.send({ type: "set_cohost", userId: co.id, isCohost: true });
      await until(() => expect(cco.state.viewer).toMatchObject({ canModerate: true, isHost: false }));
      cco.send({ type: "set_cohost", userId: other.id, isCohost: true });
      await until(() => expect(cco.errors).toEqual(["forbidden"]));
      ch.send({ type: "set_cohost", userId: host.id, isCohost: true });
      await until(() => expect(ch.errors).toEqual(["invalid_target"]));

      cco.send({ type: "update_settings", settings: { reactions: false, sixMessage: "  {name} hat Platz {platz}!  " } });
      await until(() => expect(cother.state.room.settings).toEqual({ ...defaultSettings, reactions: false, sixMessage: "{name} hat Platz {platz}!" }));
      cco.send({ type: "set_participation", userId: other.id, participation: "spectator" });
      await until(() => expect(cother.member(other.id)?.participation).toBe("spectator"));
      cco.send({ type: "update_settings", settings: { sixMessage: "" } });
      await until(() => expect(cco.errors).toEqual(["forbidden", "invalid_message"]));

      const { rows } = await pool.query("select settings from rooms where slug = $1", [slug]);
      expect(rows[0].settings.reactions).toBe(false);
      expect(rows[0].settings.bonusChains).toBe(true);
    });

    it("sends moderation history to hosts and co-hosts only, and Discord names to hosts only", async () => {
      const slug = await newRoom(host);
      const ch = await connect(slug, host);
      const [co, plain] = [await makeUser(), await makeUser()];
      const cco = await connect(slug, co);
      const cplain = await connect(slug, plain);
      ch.send({ type: "set_cohost", userId: co.id, isCohost: true });
      cplain.send({ type: "set_participation", userId: plain.id, participation: "spectator" });
      await until(() => expect(cplain.member(plain.id)?.participation).toBe("spectator"));
      await until(() => expect(cco.state.game.history.map((e) => e.type)).toEqual(["cohost_changed", "participation_changed"]));
      expect(ch.state.game.history).toEqual(cco.state.game.history);
      for (const message of cplain.messages) if (message.type === "state") expect(message.state.game.history).toEqual([]);

      expect(ch.member(plain.id)?.discordName).toBe(`erika-${plain.discordId.slice(-4)}`);
      for (const client of [cco, cplain]) expect(client.state.members.every((m) => !("discordName" in m))).toBe(true);
    });

    it("resets a nickname everywhere and shows changed nicknames live", async () => {
      const slug = await newRoom(host);
      const otherSlug = await newRoom(host);
      const ch = await connect(slug, host);
      const user = await makeUser(undefined, "Max");
      const cu = await connect(slug, user);
      const elsewhere = await connect(otherSlug, user);
      const patched = await app.inject({ method: "PATCH", url: "/api/me", cookies: cookies(user), headers: { origin: ORIGIN }, payload: { nickname: "Kapitän" } });
      expect(patched.statusCode).toBe(204);
      await until(() => expect(ch.member(user.id)?.displayName).toBe("Kapitän"));
      await until(() => expect(elsewhere.member(user.id)?.displayName).toBe("Kapitän"));
      expect(ch.member(user.id)?.hasNickname).toBe(true); // hosts see whether there is one to reset
      expect(ch.member(host.id)?.hasNickname).toBe(false);
      expect(cu.member(user.id)).not.toHaveProperty("hasNickname");

      ch.send({ type: "reset_nickname", userId: user.id });
      await until(() => expect(cu.member(user.id)?.displayName).toBe("Max"));
      await until(() => expect(elsewhere.member(user.id)?.displayName).toBe("Max"));
      await until(() => expect(ch.member(user.id)?.hasNickname).toBe(false));
      expect((await pool.query("select nickname from users where id = $1", [user.id])).rows[0].nickname).toBeNull();
      expect(ch.state.game.history.map((e) => e.type)).toEqual(["nickname_reset"]);
      expect(cu.state.game.history).toEqual([]);
    });
  });

  describe("month draw", () => {
    const monthsRoom = async () => {
      const slug = await newRoom(host);
      const ch = await connect(slug, host);
      ch.send({ type: "update_settings", settings: { draw: "months" } });
      await until(() => expect(ch.state.room.settings.draw).toBe("months"));
      return { slug, ch };
    };

    it("accepts only nonempty sets of real months and stores them in calendar order", async () => {
      const { ch } = await monthsRoom();
      for (const activeMonths of [[], [3, 3], [0], [13], [1.5]]) ch.send({ type: "update_settings", settings: { activeMonths } });
      await until(() => expect(ch.errors).toEqual(Array(5).fill("invalid_message")));
      expect(ch.state.room.settings.activeMonths).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      ch.send({ type: "update_settings", settings: { activeMonths: [12, 3] } });
      await until(() => expect(ch.state.room.settings.activeMonths).toEqual([3, 12]));
    });

    it("applies rapid host toggles individually but never removes the last month", async () => {
      const { slug, ch } = await monthsRoom();
      const player = await connect(slug, await makeUser());
      ch.send({ type: "update_settings", settings: { activeMonths: [2, 4, 8] } });
      for (const month of [2, 8, 4]) ch.send({ type: "set_month", month, active: false });
      await until(() => expect(ch.errors.length).toBeGreaterThan(0));
      expect(ch.errors).toEqual(["invalid_months"]);
      expect(ch.state.room.settings.activeMonths).toEqual([4]);
      player.send({ type: "set_month", month: 8, active: true });
      await until(() => expect(player.errors).toEqual(["forbidden"]));
      ch.send({ type: "set_month", month: 2, active: true });
      await until(() => expect(player.state.room.settings.activeMonths).toEqual([2, 4]));
      ch.send({ type: "start" });
      ch.send({ type: "set_month", month: 4, active: false });
      await until(() => expect(ch.errors).toEqual(["invalid_months", "not_in_lobby"]));
    });

    it("lets everyone block their own months in the lobby; others see counts, no names, no event", async () => {
      const { slug, ch } = await monthsRoom();
      const [u1, u2] = [await makeUser(), await makeUser()];
      const c1 = await connect(slug, u1);
      const c2 = await connect(slug, u2);
      c1.send({ type: "set_blocked_months", months: [12, 2] });
      await until(() => expect(c1.state.viewer).toMatchObject({ blockedMonths: [2, 12] }));
      await until(() => expect(c2.state.room.blockedCounts).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]));
      expect(c2.state.viewer).toMatchObject({ blockedMonths: [] });
      for (const client of [ch, c2]) {
        const raw = JSON.stringify(client.state);
        expect(raw.match(/blockedMonths/g)).toHaveLength(1); // the viewer's own only
      }
      expect((await eventsOf(slug)).map((e) => e.type)).toEqual([]);
      const { rows } = await pool.query("select blocked_months from room_members where user_id = $1", [u1.id]);
      expect(rows[0].blocked_months).toEqual([2, 12]);
    });

    it("lets only players block months", async () => {
      const { slug, ch } = await monthsRoom();
      ch.send({ type: "set_blocked_months", months: [1] }); // the creator is a spectator
      await until(() => expect(ch.errors).toEqual(["not_a_player"]));
      expect(ch.state.room.blockedCounts[0]).toBe(0);
      ch.send({ type: "set_participation", userId: host.id, participation: "player" });
      ch.send({ type: "set_blocked_months", months: [1] });
      await until(() => expect(ch.state.room.blockedCounts[0]).toBe(1));
      expect(slug).toBeTruthy();
    });

    it("refuses duplicates, months beyond the limit or not drawn, gift rooms and a running game", async () => {
      const { slug, ch } = await monthsRoom();
      const user = await makeUser();
      const cu = await connect(slug, user);
      cu.send({ type: "set_blocked_months", months: [1, 1] });
      ch.send({ type: "update_settings", settings: { maxBlockedMonths: 1, activeMonths: [1, 2, 3] } });
      await until(() => expect(cu.state.room.settings.maxBlockedMonths).toBe(1));
      cu.send({ type: "set_blocked_months", months: [1, 2] });
      cu.send({ type: "set_blocked_months", months: [12] });
      cu.send({ type: "set_blocked_months", months: [1, 2, 3, 4] });
      ch.send({ type: "update_settings", settings: { draw: "gifts" } });
      await until(() => expect(cu.state.room.settings.draw).toBe("gifts"));
      cu.send({ type: "set_blocked_months", months: [3] });
      // Two sockets: the host's switch back could otherwise reach the server first and make [3] valid.
      await until(() => expect(cu.errors).toHaveLength(5));
      ch.send({ type: "update_settings", settings: { draw: "months" } });
      await until(() => expect(cu.state.room.settings.draw).toBe("months"));
      ch.send({ type: "start" });
      await until(() => expect(cu.state.room.status).toBe("running"));
      cu.send({ type: "set_blocked_months", months: [3] });
      // A message the schema refuses is answered at once, the others after the room queue: compare as sets.
      await until(() => expect(cu.errors.toSorted()).toEqual(["invalid_message", "invalid_months", "invalid_months", "invalid_months", "invalid_months", "not_in_lobby"]));
      expect(cu.state.viewer).toMatchObject({ blockedMonths: [] });
    });

    it("applies a lower limit or March leaving the draw without losing the stored blocks", async () => {
      const { slug, ch } = await monthsRoom();
      const user = await makeUser();
      const cu = await connect(slug, user);
      cu.send({ type: "set_blocked_months", months: [12, 3, 5] });
      await until(() => expect(cu.state.viewer).toMatchObject({ blockedMonths: [3, 5, 12] }));
      ch.send({ type: "update_settings", settings: { activeMonths: [5, 12] } });
      await until(() => expect(cu.state.viewer).toMatchObject({ blockedMonths: [5, 12] }));
      ch.send({ type: "update_settings", settings: { maxBlockedMonths: 1 } });
      await until(() => expect(cu.state.viewer).toMatchObject({ blockedMonths: [5] }));
      expect(cu.state.room.blockedCounts).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
      const { rows } = await pool.query("select blocked_months from room_members where user_id = $1", [user.id]);
      expect(rows[0].blocked_months).toEqual([3, 5, 12]); // a host trying settings out loses nobody's choice
      ch.send({ type: "update_settings", settings: { maxBlockedMonths: 3, activeMonths: defaultSettings.activeMonths } });
      await until(() => expect(cu.state.viewer).toMatchObject({ blockedMonths: [3, 5, 12] }));
    });

    it("draws the months when the game finishes, also after a reload", async () => {
      const { slug, ch } = await monthsRoom();
      const users = [await makeUser(), await makeUser(), await makeUser(), await makeUser()];
      const cs = await Promise.all(users.map((u) => connect(slug, u)));
      ch.send({ type: "update_settings", settings: { activeMonths: [1, 4, 9] } });
      await until(() => expect(ch.state.room.settings.activeMonths).toEqual([1, 4, 9]));
      cs[1]!.send({ type: "set_blocked_months", months: [1] });
      await until(() => expect(ch.state.room.blockedCounts[0]).toBe(1));
      for (const c of [ch, ...cs]) await c.close();
      await until(async () => expect(app.live.roomIds()).not.toContain(await roomIdOf(slug)));
      const [a, b, c, d] = users.map((u) => u.id);
      const events: [string, object][] = [["game_started", { order: [a, b, c, d] }]];
      for (const id of [a, b, c, d]) events.push(["rolled", { userId: id, dice: [6] }], ["continued", {}]);
      events.pop();
      await pool.query(
        `insert into game_events (room_id, seq, type, actor_user_id, payload)
         select r.id, e.ord, e.type, $2, e.payload from rooms r, jsonb_to_recordset($3::jsonb) as e(ord int, type text, payload jsonb) where r.slug = $1`,
        [slug, host.id, JSON.stringify(events.map(([type, payload], i) => ({ ord: i + 1, type, payload })))],
      );
      const viewer = await connect(slug, users[0]!);
      expect(viewer.state.room.status).toBe("finished");
      expect(viewer.state.monthDraw).toEqual(assignMonths([a!, b!, c!, d!], new Map([[b!, [1]]]), [1, 4, 9]));
      expect(viewer.state.monthDraw?.teams[0]?.months).not.toContain(1);
    });

    const teamsRoom = async (count: number) => {
      const { slug, ch } = await monthsRoom();
      const users = await Promise.all(Array.from({ length: count }, () => makeUser()));
      const cs = [];
      for (const u of users) cs.push(await connect(slug, u));
      await until(() => expect(ch.state.members).toHaveLength(count + 1));
      const team = (id: string) => ch.state.members.find((m) => m.userId === id)?.team;
      const stored = async () => (await pool.query("select m.user_id, m.team from room_members m join rooms r on r.id = m.room_id where r.slug = $1 and m.team is not null", [slug])).rows.length;
      return { slug, ch, users, cs, team, stored };
    };

    it("lets hosts merge teams in steps after reducing the draw to one month", async () => {
      const { ch, users, team } = await teamsRoom(3);
      for (const user of users) ch.send({ type: "set_team", userId: user.id, team: "new" });
      await until(() => expect(users.map((u) => team(u.id))).toEqual([1, 2, 3]));
      ch.send({ type: "update_settings", settings: { activeMonths: [8] } });
      ch.send({ type: "start" });
      for (const user of users.slice(1)) ch.send({ type: "set_team", userId: user.id, team: 1 });
      ch.send({ type: "start" });
      await until(() => expect(ch.state.room.status).toBe("running"));
      expect(ch.errors).toEqual(["too_many_teams"]);
      expect(users.map((u) => team(u.id))).toEqual([1, 1, 1]);
    });

    it("lets hosts draw, change and dissolve teams; everyone sees them, and they survive a reload", async () => {
      const { slug, ch, users, cs, team, stored } = await teamsRoom(4);
      const [a, b] = [users[0]!.id, users[1]!.id];
      ch.send({ type: "draw_teams" });
      await until(() => expect(users.map((u) => team(u.id)).toSorted()).toEqual([1, 1, 2, 2]));
      expect(team(host.id)).toBeNull(); // a spectator
      ch.send({ type: "set_team", userId: a, team: "new" });
      await until(() => expect(team(a)).toBe(3));
      ch.send({ type: "set_team", userId: b, team: 3 });
      await until(() => expect(cs[2]!.state.members.find((m) => m.userId === b)?.team).toBe(3));
      expect((await eventsOf(slug)).map((e) => [e.type, e.payload])).toEqual([
        ["teams_drawn", {}],
        ["team_set", { userId: a, team: 3 }],
        ["team_set", { userId: b, team: 3 }],
      ]);
      for (const c of [ch, ...cs]) await c.close();
      await until(async () => expect(app.live.roomIds()).not.toContain(await roomIdOf(slug)));
      const again = await connect(slug, host);
      expect(again.state.members.filter((m) => m.team === 3).map((m) => m.userId).toSorted()).toEqual([a, b].toSorted());
      again.send({ type: "set_team", userId: a, team: null });
      again.send({ type: "clear_teams" });
      await until(async () => expect(await stored()).toBe(0));
      await until(() => expect(again.state.members.every((m) => m.team === null)).toBe(true));
    });

    it("lets a co-host change teams, but no member", async () => {
      const { ch, users, cs, team } = await teamsRoom(2);
      const u = users[0]!.id;
      for (const message of [{ type: "draw_teams" }, { type: "clear_teams" }, { type: "set_team", userId: u, team: "new" }] as const) cs[0]!.send(message);
      await until(() => expect(cs[0]!.errors).toEqual(["forbidden", "forbidden", "forbidden"]));
      expect(team(u)).toBeNull();
      ch.send({ type: "set_cohost", userId: u, isCohost: true });
      await until(() => expect(cs[0]!.state.viewer).toMatchObject({ canModerate: true }));
      cs[0]!.send({ type: "set_team", userId: u, team: "new" });
      await until(() => expect(team(u)).toBe(1));
    });

    it("refuses spectators, teams that are gone, gift rooms, a running game and more teams than months", async () => {
      const { slug, ch, users, cs } = await teamsRoom(1);
      const u = users[0]!.id;
      ch.send({ type: "set_team", userId: host.id, team: "new" });
      ch.send({ type: "set_team", userId: u, team: 4 });
      ch.send({ type: "update_settings", settings: { draw: "gifts" } });
      ch.send({ type: "draw_teams" });
      ch.send({ type: "update_settings", settings: { draw: "months" } });
      await until(() => expect(ch.errors).toEqual(["not_a_player", "unknown_team", "no_month_draw"]));
      // Twelve teams with December; without it the start is refused instead of leaving a team without a month.
      await pool.query(
        `with u as (insert into users (discord_id, username, display_name) select '9' || lpad(g::text, 17, '0') || $2, 'x' || g, 'X ' || g from generate_series(1, 12) g returning id, username)
         insert into room_members (room_id, user_id, participation, team) select r.id, u.id, 'player', substr(u.username, 2)::int from rooms r, u where r.slug = $1`,
        [slug, String(Date.now()).slice(-4)],
      );
      for (const c of [ch, ...cs]) await c.close();
      await until(async () => expect(app.live.roomIds()).not.toContain(await roomIdOf(slug)));
      const again = await connect(slug, host);
      // Moving a singleton would keep the count at twelve but allocate the invalid team number 13.
      const singleton = again.state.members.find((m) => m.team === 1)!;
      again.send({ type: "set_team", userId: singleton.userId, team: "new" });
      await until(() => expect(again.errors).toEqual(["too_many_teams"]));
      expect(again.state.members.find((m) => m.userId === singleton.userId)?.team).toBe(1);
      again.send({ type: "set_team", userId: u, team: "new" });
      again.send({ type: "update_settings", settings: { activeMonths: defaultSettings.activeMonths.slice(0, 11) } });
      again.send({ type: "start" });
      await until(() => expect(again.errors).toEqual(["too_many_teams", "too_many_teams", "too_many_teams"]));
      expect(again.state.room.status).toBe("lobby");
      again.send({ type: "update_settings", settings: { activeMonths: defaultSettings.activeMonths } });
      again.send({ type: "start" });
      await until(() => expect(again.state.room.status).toBe("running"));
      expect(again.state.members.find((m) => m.userId === u)?.team).toBeGreaterThan(0); // joined at the start
      again.send({ type: "draw_teams" });
      again.send({ type: "clear_teams" });
      again.send({ type: "set_team", userId: u, team: 1 });
      await until(() => expect(again.errors.slice(3)).toEqual(["not_in_lobby", "not_in_lobby", "not_in_lobby"]));
    });

    it("keeps teams right when people come and go, and over a reset", async () => {
      const { ch, users, team } = await teamsRoom(5);
      const [a, b, c, d, e] = users.map((u) => u.id) as [string, string, string, string, string];
      for (const [userId, to] of [[a, "new"], [b, 1], [c, "new"], [d, 2]] as const) ch.send({ type: "set_team", userId, team: to });
      await until(() => expect([a, b, c, d, e].map(team)).toEqual([1, 1, 2, 2, null]));
      ch.send({ type: "set_participation", userId: d, participation: "spectator" });
      await until(() => expect(team(d)).toBeNull());
      ch.send({ type: "start" }); // e has no team: the smallest one takes them
      await until(() => expect(team(e)).toBe(2));
      ch.send({ type: "remove_player", userId: c });
      await until(() => expect(team(c)).toBeNull());
      ch.send({ type: "add_player", userId: d });
      await until(() => expect(team(d)).toBe(2));
      ch.send({ type: "reset" });
      await until(() => expect(ch.state.room.status).toBe("lobby"));
      expect([a, b, c, d, e].map(team)).toEqual([1, 1, null, 2, 2]);
    });

    it("starts without teams when nobody set any", async () => {
      const { ch, users, team } = await teamsRoom(2);
      ch.send({ type: "start" });
      await until(() => expect(ch.state.room.status).toBe("running"));
      expect(users.map((u) => team(u.id))).toEqual([null, null]);
    });

    it("restores an old room with December excluded", async () => {
      const slug = await newRoom(host);
      await pool.query(`update rooms set settings = (settings - 'activeMonths') || '{"draw":"months","includeDecember":false}'::jsonb where slug = $1`, [slug]);
      const ch = await connect(slug, host);
      expect(ch.state.room.settings.activeMonths).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    });

    it("loads a room stored before the month draw as a gift room", async () => {
      const slug = await newRoom(host);
      await pool.query("update rooms set settings = settings - 'draw' - 'activeMonths' - 'maxBlockedMonths' - 'teamSize' where slug = $1", [slug]);
      const ch = await connect(slug, host);
      expect(ch.state.room.settings).toMatchObject({ draw: "gifts", activeMonths: defaultSettings.activeMonths, maxBlockedMonths: 3, teamSize: 2 });
      expect(ch.state.monthDraw).toBeNull();
    });
  });

  describe("robustness", () => {
    it("rejects invalid messages without closing, and closes on oversized ones", async () => {
      const slug = await newRoom(host);
      const watcher = await connect(slug, await makeUser());
      const user = await makeUser();
      const client = await connect(slug, user);
      for (const bad of ["not json", "null", "{}", '{"type":"nope"}', '{"type":"set_participation"}', JSON.stringify({ type: "set_participation", userId: user.id, participation: "host" })]) {
        client.send(bad);
      }
      client.ws.send(new Uint8Array([1, 2, 3]));
      await until(() => expect(client.errors).toHaveLength(7));
      expect(new Set(client.errors)).toEqual(new Set(["invalid_message"]));
      const error = client.messages.findLast((m) => m.type === "error"); // an "alive" heartbeat can arrive after it
      expect(error).toMatchObject({ type: "error", message: "Diese Nachricht versteht der Server nicht." });

      client.send({ type: "set_participation", userId: user.id, participation: "spectator", padding: "x".repeat(MAX_CLIENT_MESSAGE_BYTES) });
      expect((await client.closed).code).toBe(1009);
      await until(() => expect(watcher.member(user.id)?.connected).toBe(false));
      expect(watcher.member(user.id)?.participation).toBe("player");
      expect((await app.inject({ url: "/healthz" })).statusCode).toBe(200);
    });

    it("rate-limits a burst and closes on repeated violations", async () => {
      const slug = await newRoom(host);
      const user = await makeUser();
      // Keep socket timers real but stop the budget from refilling while the runner processes this burst.
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
      try {
        const client = await connect(slug, user);
        for (let i = 0; i < 25; i++) client.send("{}");
        await until(() => expect(client.errors).toHaveLength(25));
        // The connect took one message from the budget.
        expect(client.errors.filter((e) => e === "invalid_message")).toHaveLength(MESSAGE_BURST - 1);
        expect(client.errors.filter((e) => e === "rate_limited")).toHaveLength(26 - MESSAGE_BURST);
        for (let i = 0; i < MAX_STRIKES + 5; i++) client.send("{}");
        expect((await client.closed).code).toBe(1008);
        await until(() => expect(logs.some((l) => l.msg === "ws closed" && l.reason === "rate limit")).toBe(true));
      } finally {
        clock.mockRestore();
      }
    });

    it("serializes concurrent messages: 50 changes, seq without gaps", async () => {
      const slug = await newRoom(host);
      const users = await Promise.all(Array.from({ length: 5 }, () => makeUser()));
      const cs = await Promise.all(users.map((u) => connect(slug, u)));
      cs.forEach((c, i) => {
        for (let n = 0; n < 10; n++) c.send({ type: "set_participation", userId: users[i]!.id, participation: n % 2 === 0 ? "spectator" : "player" });
      });
      await until(async () => expect(await eventsOf(slug)).toHaveLength(50));
      const events = await eventsOf(slug);
      expect(events.map((e) => e.seq)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
      await until(() => expect(cs[0]!.state.members.filter((m) => m.participation === "player")).toHaveLength(5));
      for (const c of cs) expect(c.errors).toEqual([]);
    });

    it("cuts off a socket that does not answer pings", async () => {
      const slug = await newRoom(host);
      const watcher = await connect(slug, await makeUser());
      const user = await makeUser();
      // A raw upgrade: nothing answers the server's pings.
      const { status, socket } = await upgrade(`/ws/rooms/${slug}`, { cookie: `${SESSION_COOKIE}=${user.token}`, origin: ORIGIN });
      expect(status).toBe(101);
      socket!.resume(); // read the pings, so the server's close is noticed
      const closed = new Promise((resolve) => socket!.on("close", resolve));
      // It joined (presence is batched, so a socket this short-lived may never show as connected).
      await until(() => expect(watcher.member(user.id)).toBeDefined());
      await closed;
      await until(() => expect(watcher.member(user.id)?.connected).toBe(false));
      expect(watcher.ws.readyState).toBe(WebSocket.OPEN); // Node's client answers pings
      expect(logs.some((l) => l.msg === "ws closed" && l.reason === "ping timeout" && l.userId === user.id)).toBe(true);
    });

    it("logs connects and closes with user ids, never names or payloads", async () => {
      const slug = await newRoom(host);
      const user = await makeUser(undefined, "Geheimname");
      logs.length = 0;
      const client = await connect(slug, user);
      client.send({ type: "set_participation", userId: user.id, participation: "spectator" });
      await until(() => expect(client.member(user.id)?.participation).toBe("spectator"));
      await client.close();
      await until(() => expect(logs.some((l) => l.msg === "ws closed")).toBe(true));
      expect(logs.find((l) => l.msg === "ws connected")).toMatchObject({ userId: user.id });
      const text = JSON.stringify(logs);
      for (const value of ["Geheimname", user.discordId, user.token, "set_participation", slug]) expect(text).not.toContain(value);
    });
  });

  describe("abuse limits", () => {
    it("shares one message budget among all sockets of a person in a room", async () => {
      const slug = await newRoom(host);
      const user = await makeUser();
      const tabs = [await connect(slug, user), await connect(slug, user), await connect(slug, user)];
      for (const tab of tabs) for (let i = 0; i < 8; i++) tab.send("{}");
      await until(() => expect(tabs.flatMap((t) => t.errors)).toHaveLength(24));
      expect(tabs.flatMap((t) => t.errors).filter((e) => e === "rate_limited").length).toBeGreaterThanOrEqual(4);
    });

    it(`allows ${MAX_SOCKETS_PER_USER} sockets per person and room; the next one closes the oldest`, async () => {
      const slug = await newRoom(host);
      const user = await makeUser();
      const tabs: Awaited<ReturnType<typeof connect>>[] = [];
      for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) tabs.push(await connect(slug, user));
      const extra = await connect(slug, user); // a phone back on the network is let in
      expect(extra.state.room.slug).toBe(slug);
      expect(await tabs[0]!.closed).toEqual({ code: 1008, reason: "Dieser Raum ist in zu vielen Tabs offen. Dieser Tab wurde geschlossen." });
      const other = await connect(slug, await makeUser()); // others are not affected
      expect(other.state.room.slug).toBe(slug);
    });

    it("limits nickname changes per IP", async () => {
      const user = await makeUser();
      const patch = () =>
        app.inject({ method: "PATCH", url: "/api/me", cookies: cookies(user), headers: { origin: ORIGIN }, payload: { nickname: "Max" }, remoteAddress: "192.0.2.9" });
      for (let i = 0; i < NICKNAME_LIMIT_PER_MINUTE; i++) expect((await patch()).statusCode).toBe(204);
      expect((await patch()).statusCode).toBe(429);
    });
  });

  describe("memory and database stay in step", () => {
    it("reloads a room whose memory fell behind the database instead of wedging it", async () => {
      const slug = await newRoom(host);
      const ch = await connect(slug, host);
      const user = await makeUser();
      const cu = await connect(slug, user);
      // A write the server did not see, as if a COMMIT succeeded but its reply was lost.
      await pool.query(
        "insert into game_events (room_id, seq, type, actor_user_id, payload) select id, 1, 'participation_changed', $2, $3 from rooms where slug = $1",
        [slug, host.id, { userId: host.id, participation: "player" }],
      );
      const toSpectator = { type: "set_participation", userId: user.id, participation: "spectator" };
      cu.send(toSpectator);
      await until(() => expect(cu.errors).toEqual(["internal"]));
      cu.send(toSpectator);
      await until(() => expect(cu.member(user.id)?.participation).toBe("spectator"));
      expect((await eventsOf(slug)).map((e) => e.seq)).toEqual([1, 2]);
      await until(() => expect(ch.state.game.history.map((e) => e.seq)).toEqual([1, 2]));
    });

    it("closes the room's sockets with 1012 when it cannot be reloaded", async () => {
      const timeout = new URL(dbUrl!);
      timeout.searchParams.set("options", "-c statement_timeout=300");
      const { app: slow } = await makeApp(env, timeout.href);
      await slow.listen({ port: 0, host: "127.0.0.1" });
      const admin = new pg.Client({ connectionString: dbUrl });
      await admin.connect();
      try {
        const slug = await newRoom(host, slow);
        const user = await makeUser();
        const client = await connect(slug, user, (slow.server.address() as AddressInfo).port);
        await admin.query("begin");
        await admin.query("lock table game_events in access exclusive mode");
        client.send({ type: "set_participation", userId: user.id, participation: "spectator" });
        expect(await client.closed).toEqual({ code: 1012, reason: "Der Raum wird neu geladen. Bitte verbinde dich neu." });
      } finally {
        await admin.query("rollback");
        await admin.end();
        await slow.close();
      }
    });

    // Found by the acceptance harness: a client that did not answer the close handshake held the shutdown for
    // ws's 30 s close timeout, so `podman restart` / `docker compose up` killed the app after 10 s.
    it("closes every socket with 1012 on shutdown without waiting for clients that never answer", async () => {
      const { app: stopping } = await makeApp(env, dbUrl);
      await stopping.listen({ port: 0, host: "127.0.0.1" });
      const stoppingPort = (stopping.server.address() as AddressInfo).port;
      const slug = await newRoom(host, stopping);
      const polite = await connect(slug, await makeUser(), stoppingPort);
      const silent = await makeUser();
      const { status, socket } = await upgrade(`/ws/rooms/${slug}`, { cookie: `${SESSION_COOKIE}=${silent.token}`, origin: ORIGIN }, stoppingPort);
      expect(status).toBe(101);
      socket!.resume(); // reads the close frame, never answers it
      const cut = new Promise((resolve) => socket!.on("close", resolve));
      await until(() => expect(stopping.live.userIds()).toContain(silent.id));
      const started = Date.now();
      await stopping.close();
      expect(Date.now() - started).toBeLessThan(SHUTDOWN_GRACE_MS + 1000);
      expect(await polite.closed).toEqual({ code: 1012, reason: "Der Server startet neu. Bitte verbinde dich neu." });
      await cut;
    });

    it("closes the sockets of a room that was deleted underneath", async () => {
      const slug = await newRoom(host);
      const roomId = await roomIdOf(slug);
      const user = await makeUser();
      const client = await connect(slug, user);
      await pool.query("delete from rooms where id = $1", [roomId]);
      client.send({ type: "set_participation", userId: user.id, participation: "spectator" });
      expect(await client.closed).toEqual({ code: 4004, reason: "Raum existiert nicht mehr." });
      expect(app.live.roomIds()).not.toContain(roomId);
      expect((await upgrade(`/ws/rooms/${slug}`, { cookie: `${SESSION_COOKIE}=${user.token}`, origin: ORIGIN })).status).toBe(404);
    });

    it("forgets a room when its last socket closes and reads it again on the next join", async () => {
      const slug = await newRoom(host);
      const roomId = await roomIdOf(slug);
      const user = await makeUser();
      const first = await connect(slug, user);
      expect(app.live.roomIds()).toContain(roomId);
      expect(app.live.userIds()).toContain(user.id);
      await first.close();
      await until(() => expect(app.live.roomIds()).not.toContain(roomId));
      expect(app.live.userIds()).not.toContain(user.id);
      await pool.query("update rooms set name = 'Umbenannt' where id = $1", [roomId]);
      const again = await connect(slug, user);
      expect(again.state.room.name).toBe("Umbenannt");
    });

    it("cleanup spares rooms with connections and the people connected", async () => {
      const slug = await newRoom(host);
      const roomId = await roomIdOf(slug);
      const user = await makeUser();
      const client = await connect(slug, user);
      await pool.query("update rooms set last_activity_at = now() - interval '400 days' where id = $1", [roomId]);
      await pool.query("update users set last_login_at = now() - interval '400 days' where id = $1", [user.id]);
      // A login 400 days ago has no valid session left; a valid one keeps the user (cleanup.ts).
      await pool.query("update sessions set expires_at = now() - interval '1 second' where user_id = $1", [user.id]);
      await runCleanup(pool, 90, app.live);
      expect(await roomIdOf(slug)).toBe(roomId);
      await client.close();
      await until(() => expect(app.live.roomIds()).not.toContain(roomId));
      await runCleanup(pool, 90, app.live);
      expect(await roomIdOf(slug)).toBeUndefined();
      expect((await pool.query("select 1 from users where id = $1", [user.id])).rows).toEqual([]);
    });
  });

  describe("sessions end their sockets", () => {
    it("closes the sockets of a session on logout, and only those", async () => {
      const slug = await newRoom(host);
      const user = await makeUser();
      const mine = await connect(slug, user);
      const other = await connect(slug, await makeUser());
      const res = await app.inject({ method: "POST", url: "/auth/logout", cookies: cookies(user), headers: { origin: ORIGIN } });
      expect(res.statusCode).toBe(204);
      expect(await mine.closed).toEqual({ code: 4001, reason: "Du hast dich abgemeldet. Melde dich wieder an, um weiterzumachen." });
      expect(other.ws.readyState).toBe(WebSocket.OPEN);
    });

    it("closes a socket when its session expires", async () => {
      const slug = await newRoom(host);
      const client = await connect(slug, await makeUser(undefined, "Erika", "1 second"));
      expect(await client.closed).toEqual({ code: 4001, reason: "Sitzung abgelaufen. Bitte melde dich neu an." });
    });
  });

  it("joins 100 sockets into a room with a long history without a broadcast storm", { timeout: 60_000 }, async () => {
    const n = 100;
    const slug = await newRoom(host);
    const roomId = await roomIdOf(slug);
    const users = await Promise.all(Array.from({ length: n }, () => makeUser()));
    // Co-hosts see the moderation history, so every state carries all 600 events.
    await pool.query("insert into room_members (room_id, user_id, participation, is_cohost) select $1, unnest($2::uuid[]), 'player', true", [roomId, users.map((u) => u.id)]);
    await pool.query(
      `insert into game_events (room_id, seq, type, actor_user_id, payload)
       select $1, g, 'participation_changed', $2::uuid, jsonb_build_object('userId', $2::text, 'participation', 'spectator') from generate_series(1, 600) g`,
      [roomId, host.id],
    );
    const stringify = vi.spyOn(JSON, "stringify");
    const renders = () => stringify.mock.calls.filter(([v]) => typeof v === "object" && v !== null && ("members" in v || "state" in v)).length;
    try {
      const started = performance.now();
      const cs = users.map((u) => open(slug, u));
      await until(() => {
        for (const c of cs) expect(c.messages.findLast((m) => m.type === "state")?.state.members.filter((m) => m.connected)).toHaveLength(n);
      });
      const ms = Math.round(performance.now() - started);
      const states = cs.reduce((sum, c) => sum + c.messages.filter((m) => m.type === "state").length, 0);
      const megabytes = (cs.reduce((sum, c) => sum + c.bytes, 0) / 1e6).toFixed(1);
      console.info(`${n} joins: ${states} state messages, ${megabytes} MB, ${ms} ms, ${renders()} renders`);
      expect(states).toBeLessThanOrEqual(2 * n);
      expect(ms).toBeLessThan(15_000);

      // One change: one rendering per audience (all are co-hosts here), shared by all sockets.
      stringify.mockClear();
      cs[0]!.send({ type: "set_participation", userId: users[0]!.id, participation: "spectator" });
      await until(() => {
        for (const c of cs) expect(c.state.members.find((m) => m.userId === users[0]!.id)?.participation).toBe("spectator");
      });
      expect(renders()).toBe(1);
      for (const c of cs) c.ws.close();
    } finally {
      stringify.mockRestore();
    }
  });

  it("rebuilds the same state after a restart", async () => {
    const first = await makeApp(env, dbUrl);
    await first.app.listen({ port: 0, host: "127.0.0.1" });
    const firstPort = (first.app.server.address() as AddressInfo).port;
    const slug = await newRoom(host, first.app);
    const [co, user] = [await makeUser(), await makeUser()];
    const ch = await connect(slug, host, firstPort);
    const cco = await connect(slug, co, firstPort);
    const cu = await connect(slug, user, firstPort);
    ch.send({ type: "set_cohost", userId: co.id, isCohost: true });
    cu.send({ type: "set_participation", userId: user.id, participation: "spectator" });
    cco.send({ type: "update_settings", settings: { bonusChains: false } });
    await until(() => expect(ch.state.room.settings.bonusChains).toBe(false));
    await until(() => expect(ch.state.game.history).toHaveLength(2));
    await cco.close();
    await cu.close();
    await until(() => expect(ch.state.members.filter((m) => m.connected)).toHaveLength(1));
    const before = ch.state;
    await ch.close();
    await first.app.close();

    const again = await connect(slug, host); // the shared app has never loaded this room
    expect(again.state).toEqual(before);
  });
});
