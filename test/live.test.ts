import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import request from "supertest";
import { afterEach, beforeEach, expect, test } from "vitest";
import WebSocket from "ws";
import { createApp } from "../src/app.js";
import { migrate, type Db } from "../src/db.js";
import { Commentator } from "../src/commentary.js";
import { ballsSince, KEEP, MatchEngine } from "../src/engine.js";
import { isLegal, OVERS, runsOf, scorecard, scriptFor, SCRIPTS, type Ball } from "../src/game.js";
import { attachHub } from "../src/hub.js";

let db: Db;
let engine: MatchEngine;
let server: Server;
let hub: ReturnType<typeof attachHub>;

beforeEach(async () => {
  db = new PGlite() as unknown as Db;
  await migrate(db);
  engine = new MatchEngine(db, "demo", new Commentator(db));
  await engine.load();
  const engines = new Map([["demo", engine]]);
  server = createServer(createApp(db, "test-secret-that-is-at-least-32-chars", engines));
  hub = attachHub(server, engines);
  await new Promise<void>((r) => server.listen(0, r));
});
afterEach(() => {
  hub.close();
  server.close();
});

const bowl = async (n: number) => {
  for (let i = 0; i < n; i++) await engine.step();
};
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

async function fan(query = "") {
  const messages: any[] = [];
  const ws = new WebSocket(`ws://localhost:${(server.address() as AddressInfo).port}/ws?matchId=demo${query}`);
  ws.on("message", (d) => messages.push(JSON.parse(String(d))));
  await new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject));
  return { ws, messages, seqs: () => messages.filter((m) => m.type === "ball").map((m) => m.seq) };
}

test("scorecard follows the rules for wides, no-balls, byes and wickets", () => {
  const base = { loop: 1, innings: 1, over: 1, batter: "A", bowler: "X", runsBat: 0, extras: 0, extraType: null, wicket: false };
  const balls = [
    { ...base, runsBat: 4 },
    { ...base, extras: 1, extraType: "wide" },
    { ...base, runsBat: 1, extras: 1, extraType: "noball" },
    { ...base, extras: 1, extraType: "bye" },
    { ...base, wicket: true },
  ].map((b, i) => ({ ...b, seq: i + 1, ball: i + 1 })) as Ball[];
  const card = scorecard(balls).innings[0];
  expect(card).toMatchObject({ runs: 8, wickets: 1, overs: "0.3", runRate: 16, extras: 3 });
  expect(card.batters[0]).toMatchObject({ runs: 5, balls: 4, fours: 1, out: true });
  expect(card.bowlers[0]).toMatchObject({ runs: 7, wickets: 1, overs: "0.3" });
});

test("every scripted match is legal cricket and has a result", () => {
  for (let loop = 1; loop <= SCRIPTS; loop++) {
    const script = scriptFor(loop);
    const [first, second] = [1, 2].map((n) => script.filter((d) => d.innings === n));
    const total = (ds: typeof first) => ds.reduce((sum, d) => sum + runsOf(d), 0);
    const wickets = (ds: typeof first) => ds.filter((d) => d.wicket).length;
    expect(first.filter(isLegal).length === OVERS * 6 || wickets(first) === 10).toBe(true);
    const chased = total(second) > total(first);
    expect(chased || second.filter(isLegal).length === OVERS * 6 || wickets(second) === 10).toBe(true);
    if (chased) expect(total(second.slice(0, -1))).toBeLessThanOrEqual(total(first));
    for (const innings of [first, second]) {
      const lastOver = innings.at(-1)!.over;
      for (let over = 1; over < lastOver; over++) {
        expect(innings.filter((d) => d.over === over && isLegal(d))).toHaveLength(6);
      }
    }
    expect(scorecard(script.map((d, i) => ({ ...d, seq: i + 1, loop }))).result).toBeTruthy();
  }
});

test("seq keeps rising when the match loops, and a restart carries on from the same ball", async () => {
  const length = scriptFor(1).length;
  await bowl(length - 2);
  engine = new MatchEngine(db, "demo", new Commentator(db)); // restart
  await engine.load();
  await bowl(5);
  const balls = await ballsSince(db, "demo", 0);
  expect(balls.map((b) => b.seq)).toEqual(range(1, length + 3));
  expect(balls.filter((b) => b.loop === 1)).toHaveLength(length);
  expect(balls.slice(-3)).toMatchObject(scriptFor(2).slice(0, 3).map((d, i) => ({ ...d, seq: length + 1 + i, loop: 2 })));
});

test("two servers running at once agree on every ball", async () => {
  const other = new MatchEngine(db, "demo", new Commentator(db));
  await other.load();
  const seen: number[] = [];
  other.onMessage((m) => m.type === "ball" && seen.push(m.seq as number));
  await bowl(3);
  for (let i = 0; i < 3; i++) await Promise.all([engine.step(), other.step()]);
  await other.step();
  const stored = await ballsSince(db, "demo", 0);
  expect(stored.map((b) => b.seq)).toEqual(range(1, stored.length));
  expect(seen).toEqual(range(1, seen.length));
  expect(other.since(0)).toEqual(stored);
});

test("old balls are deleted, the newest are kept", async () => {
  await db.query(
    `INSERT INTO balls (match_id, seq, loop, innings, over, ball, batter, bowler)
     SELECT 'demo', n, 1, 1, 1, 1, 'A', 'X' FROM generate_series(1, $1::int) n`, [KEEP + 99],
  );
  await engine.load();
  await bowl(1);
  const { rows } = await db.query("SELECT min(seq) AS min, count(*)::int AS n FROM balls");
  expect(rows[0]).toEqual({ min: 101, n: KEEP });
});

test("GET balls returns only balls after since", async () => {
  await bowl(5);
  const get = (q: string) => request(server).get(`/api/matches/demo/balls${q}`);
  expect((await get("?since=3")).body.balls.map((b: Ball) => b.seq)).toEqual([4, 5]);
  expect((await get("")).body.balls).toHaveLength(5);
  expect((await get("?since=abc")).status).toBe(400);
  expect((await request(server).get("/api/matches/nope/balls")).status).toBe(404);
  expect((await request(server).get("/api/matches/demo")).body.score.lastSeq).toBe(5);
});

test("50 fans all get every ball", async () => {
  const fans = await Promise.all(Array.from({ length: 50 }, () => fan()));
  await bowl(10);
  await expect.poll(() => fans.every((f) => f.seqs().length === 10)).toBe(true);
  for (const f of fans) expect(f.seqs()).toEqual(range(1, 10));
});

test("a fan reconnecting mid-match gets missed balls first, with no gap and no repeat", async () => {
  await bowl(20);
  const bowling = bowl(30); // balls keep coming while the fan reconnects
  const back = await fan("&since=7");
  await bowling;
  await expect.poll(() => back.seqs().length).toBe(43);
  expect(back.seqs()).toEqual(range(8, 50));
});

test("bad WebSocket addresses are refused", async () => {
  await expect(fan("&since=-1")).rejects.toThrow("400");
  await expect(fan("x")).rejects.toThrow("404");
});
