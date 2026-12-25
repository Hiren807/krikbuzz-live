import { PGlite } from "@electric-sql/pglite";
import request from "supertest";
import { beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/app.js";
import { isAbusive, rateLimiter } from "../src/chat.js";
import { migrate, type Db } from "../src/db.js";
import { Commentator } from "../src/commentary.js";
import { MatchEngine, type Message } from "../src/engine.js";
import { OVERS, runsOf, scriptFor, SCRIPTS } from "../src/game.js";
import { pointsFor } from "../src/predictions.js";

let db: Db;
let engine: MatchEngine;
let app: ReturnType<typeof createApp>;
let messages: Message[];

beforeEach(async () => {
  db = new PGlite() as unknown as Db;
  await migrate(db);
  engine = new MatchEngine(db, "demo", new Commentator(db));
  await engine.load();
  messages = [];
  engine.onMessage((m) => messages.push(m));
  app = createApp(db, "test-secret-that-is-at-least-32-chars", new Map([["demo", engine]]));
});

const join = async (name: string) =>
  (await request(app).post("/api/auth/signup").send({ email: `${name}@example.com`, password: "password123", name })).body.token as string;
const post = (path: string, token: string, body: object) =>
  request(app).post(`/api/matches/demo/${path}`).set("Authorization", `Bearer ${token}`).send(body);
const predict = (token: string, innings: number, over: number, bucket = "0-5") => post("predictions", token, { innings, over, bucket });
const board = async () => (await request(app).get("/api/matches/demo/leaderboard")).body.leaderboard;

// Bowls until the given over of the first match is finished.
const bowlThrough = async (innings: number, over: number) => {
  const script = scriptFor(1);
  const end = script.findLastIndex((d) => d.innings === innings && d.over === over) + 1;
  while (engine.lastSeq < end) await engine.step();
};
const overRuns = (innings: number, over: number) =>
  scriptFor(1).filter((d) => d.innings === innings && d.over === over).reduce((sum, d) => sum + runsOf(d), 0);

test("points: 10 for the right bucket, 3 for the one beside it, 0 for the far one", () => {
  expect([0, 5].map((r) => pointsFor("0-5", r))).toEqual([10, 10]);
  expect([6, 10].map((r) => pointsFor("0-5", r))).toEqual([3, 3]);
  expect(pointsFor("0-5", 11)).toBe(0);
  expect([5, 6, 10, 11].map((r) => pointsFor("6-10", r))).toEqual([3, 10, 10, 3]);
  expect([5, 10, 11].map((r) => pointsFor("11+", r))).toEqual([0, 3, 10]);
});

test("an over locks on its first ball, and the next one stays open", async () => {
  const fan = await join("fan");
  expect(engine.score().nextOver).toMatchObject({ innings: 1, over: 1 });
  expect((await predict(fan, 1, 1)).status).toBe(201);
  await engine.step();
  const late = await join("late");
  expect((await predict(late, 1, 1)).status).toBe(409);
  expect(engine.score().nextOver).toMatchObject({ innings: 1, over: 2 });
  expect((await predict(late, 1, 2)).status).toBe(201);
});

test("a fan gets one prediction per over, even with ten requests at once", async () => {
  const fan = await join("fan");
  const results = await Promise.all(Array.from({ length: 10 }, () => predict(fan, 1, 1)));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409)).toHaveLength(9);
});

test("a prediction racing the first ball is never saved after that ball", async () => {
  const fan = await join("fan");
  const [, late] = await Promise.all([engine.step(), predict(fan, 1, 1)]);
  const { rows } = await db.query("SELECT * FROM predictions");
  expect(rows).toHaveLength(late.status === 201 ? 1 : 0);
  expect((await predict(await join("later"), 1, 1)).status).toBe(409);
});

test("predictions are scored when the over ends, and the leaderboard goes out live", async () => {
  const [ann, bob] = [await join("ann"), await join("bob")];
  await predict(ann, 1, 1, "0-5");
  await predict(bob, 1, 1, "11+");
  await engine.step();
  expect(await board()).toEqual([]);
  await bowlThrough(1, 1);
  const runs = overRuns(1, 1);
  const expected = [["ann", pointsFor("0-5", runs)], ["bob", pointsFor("11+", runs)]].sort((a, b) => Number(b[1]) - Number(a[1]));
  const live = messages.filter((m) => m.type === "leaderboard");
  expect(live).toHaveLength(1);
  expect((await board()).map((r: any) => [r.name, r.points])).toEqual(expected);
  expect(live[0].leaderboard).toEqual(await board());
});

test("predictions left unscored by a crash are scored later", async () => {
  const fan = await join("fan");
  await predict(fan, 1, 1);
  await bowlThrough(1, 1);
  await db.query("UPDATE predictions SET points = NULL");
  engine = new MatchEngine(db, "demo", new Commentator(db));
  await engine.load();
  await bowlThrough(1, 2);
  expect((await board())[0].points).toBe(pointsFor("0-5", overRuns(1, 1)));
});

test("during the last over, fans predict the first over of the next match", async () => {
  const fan = await join("fan");
  while (engine.score().nextOver.over !== 1 || engine.score().currentInnings !== 2) await engine.step();
  expect((await predict(fan, 1, 1)).status).toBe(201);
  expect((await predict(fan, 2, 1)).status).toBe(engine.score().result ? 201 : 409);
  while (engine.score().loop === 1 || engine.score().currentOver < 2) await engine.step();
  const { rows } = await db.query("SELECT loop, points FROM predictions WHERE innings = 1");
  expect(rows).toEqual([{ loop: 2, points: expect.any(Number) }]);
});

test("an over that never happens scores 0", async () => {
  // Find a match where the chase finishes before the last over.
  const loop = Array.from({ length: SCRIPTS }, (_, i) => i + 1).find((l) => scriptFor(l).at(-1)!.over < OVERS)!;
  const script = scriptFor(loop);
  for (const [i, d] of script.slice(0, -1).entries()) {
    await db.query(
      `INSERT INTO balls (match_id, seq, loop, innings, over, ball, batter, bowler, runs_bat, extras, extra_type, wicket)
       VALUES ('demo', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [i + 1, loop, d.innings, d.over, d.ball, d.batter, d.bowler, d.runsBat, d.extras, d.extraType, d.wicket],
    );
  }
  await engine.load();
  const fan = await join("fan");
  expect((await predict(fan, 2, OVERS)).status).toBe(201);
  await engine.step();
  expect(engine.score().result).toContain("won");
  expect((await board())[0].points).toBe(0);
});

test("bad predictions are refused", async () => {
  const fan = await join("fan");
  expect((await predict(fan, 1, 1, "7-9")).status).toBe(400);
  expect((await predict(fan, 3, 1)).status).toBe(400);
  expect((await request(app).post("/api/matches/demo/predictions").send({ innings: 1, over: 1, bucket: "0-5" })).status).toBe(401);
});

test("chat is saved, sent live, and limited to 5 messages per 10 seconds", async () => {
  const fan = await join("fan");
  for (let i = 1; i <= 5; i++) expect((await post("chat", fan, { text: `shot ${i}` })).status).toBe(201);
  const sixth = await post("chat", fan, { text: "shot 6" });
  expect(sixth.status).toBe(429);
  expect(Number(sixth.headers["retry-after"])).toBeGreaterThan(0);
  expect((await post("chat", await join("other"), { text: "hello" })).status).toBe(201);
  await vi.waitFor(() => expect(messages.filter((m) => m.type === "chat")).toHaveLength(12)); // each gets a reply
  const saved = (await request(app).get("/api/matches/demo/chat")).body.messages;
  expect(saved.filter((m: any) => !m.bot).map((m: any) => m.text)).toEqual(["shot 1", "shot 2", "shot 3", "shot 4", "shot 5", "hello"]);
});

test("the bot answers every chat message, with numbers from the scorecard only", async () => {
  await bowlThrough(1, 1);
  const { runs, wickets } = engine.score().innings.at(-1)!;
  const chat = async () => (await request(app).get("/api/matches/demo/chat")).body.messages;
  const replyTo = async (text: string) => {
    const before = (await chat()).length;
    await post("chat", fan, { text });
    await vi.waitFor(async () => expect(await chat()).toHaveLength(before + 2));
    return (await chat()).at(-1);
  };
  const fan = await join("Asha");
  expect(await replyTo("what is the score?")).toMatchObject({ name: "Match Bot", bot: true, text: expect.stringContaining(`@Asha Mumbai Mavericks are ${runs}/${wickets}`) });
  expect((await replyTo("hello everyone")).text).toContain(`Hello! Mumbai Mavericks are ${runs}/${wickets}`);
  expect((await replyTo("Delhi will win 500 to 0")).text).toMatch(/^@Asha I can't see the future/);
  expect((await replyTo("what a shot!")).text).toMatch(/^@Asha Thanks for joining in! .* bowled the last ball/);
  expect((await replyTo("is it raining there?")).text).toContain("that isn't in it");
  // It never repeats what the fan wrote, so it cannot be used to spread a made-up number.
  expect((await chat()).filter((m: any) => m.bot).map((m: any) => m.text).join()).not.toContain("500");
});

test("the rate limit opens again as old messages leave the window", () => {
  let time = 0;
  const wait = rateLimiter(5, 10_000, () => time);
  for (let i = 0; i < 5; i++) expect(wait(1)).toBe(0);
  time = 4000;
  expect(wait(1)).toBe(6000);
  time = 10_000;
  expect(wait(1)).toBe(0);
});

test("abuse gets 422 and is never shown", async () => {
  const fan = await join("fan");
  expect((await post("chat", fan, { text: "you 1d1ot" })).status).toBe(422);
  expect((await post("chat", fan, { text: "   " })).status).toBe(400);
  expect((await post("chat", fan, { text: "x".repeat(281) })).status).toBe(400);
  expect(messages.filter((m) => m.type === "chat")).toHaveLength(0);
  for (const fine of ["What a shot!!!", "Sharma's class act", "Need 11 off 6", "Scunthorpe fans here"]) expect(isAbusive(fine)).toBe(false);
  for (const bad of ["FUUUCK this", "b@stard", "Kill yourself"]) expect(isAbusive(bad)).toBe(true);
});
