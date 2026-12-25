import { PGlite } from "@electric-sql/pglite";
import request from "supertest";
import { beforeAll, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { seedUser } from "../src/auth.js";
import { migrate, type Db } from "../src/db.js";
import { Commentator } from "../src/commentary.js";
import { MatchEngine } from "../src/engine.js";

let db: Db;
let app: ReturnType<typeof createApp>;
const fan = { email: "fan@example.com", password: "password123", name: "Fan" };
const simulate = (token: string) =>
  request(app).post("/api/matches/demo/simulate").set("Authorization", `Bearer ${token}`);

beforeAll(async () => {
  db = new PGlite() as unknown as Db;
  await migrate(db);
  await migrate(db); // must be safe on every restart
  await seedUser(db, "admin", "Admin", "admin@example.com", "adminpass123");
  app = createApp(db, "test-secret-that-is-at-least-32-chars", new Map([["demo", new MatchEngine(db, "demo", new Commentator(db))]]));
});

test("health matches the contract exactly", async () => {
  expect((await request(app).get("/api/health")).body).toEqual({ status: "ok" });
});

test("signup returns a token and a fan, never the hash or a chosen role", async () => {
  const res = await request(app).post("/api/auth/signup").send({ ...fan, role: "admin" });
  expect(res.status).toBe(201);
  expect(res.body.token).toBeTypeOf("string");
  expect(res.body.user).toEqual({ id: expect.any(Number), email: fan.email, name: "Fan", role: "fan" });
});

test("duplicate email is refused, whatever its case", async () => {
  expect((await request(app).post("/api/auth/signup").send({ ...fan, email: "FAN@example.com" })).status).toBe(409);
});

test("bad input gets 400", async () => {
  expect((await request(app).post("/api/auth/signup").send({ ...fan, email: "x" })).status).toBe(400);
  expect((await request(app).post("/api/auth/signup").send({ ...fan, password: "short" })).status).toBe(400);
  expect((await request(app).post("/api/auth/login").set("Content-Type", "application/json").send("{bad")).status).toBe(400);
});

test("login works, and wrong password and unknown email look the same", async () => {
  expect((await request(app).post("/api/auth/login").send(fan)).status).toBe(200);
  const wrong = await request(app).post("/api/auth/login").send({ ...fan, password: "nope" });
  const unknown = await request(app).post("/api/auth/login").send({ ...fan, email: "no@example.com" });
  expect([wrong.status, unknown.status]).toEqual([401, 401]);
  expect(wrong.body).toEqual(unknown.body);
});

test("simulate: 401 without login, 403 for a fan, allowed for admin until demoted", async () => {
  expect((await request(app).post("/api/matches/demo/simulate")).status).toBe(401);
  expect((await simulate("forged.token.here")).status).toBe(401);
  const f = await request(app).post("/api/auth/login").send(fan);
  expect((await simulate(f.body.token)).status).toBe(403);
  const a = await request(app).post("/api/auth/login").send({ email: "admin@example.com", password: "adminpass123" });
  expect((await simulate(a.body.token)).status).toBe(200);
  await db.query("UPDATE users SET role = 'fan' WHERE email = 'admin@example.com'");
  expect((await simulate(a.body.token)).status).toBe(403);
});

test("simulate is limited to 5 times a minute, and rejects silly amounts", async () => {
  await seedUser(db, "admin", "Judge", "judge@example.com", "judgepass123");
  const { body } = await request(app).post("/api/auth/login").send({ email: "judge@example.com", password: "judgepass123" });
  expect((await simulate(body.token).send({ balls: 31 })).status).toBe(400);
  expect((await simulate(body.token).send({ balls: 2 })).body.balls).toHaveLength(2);
  for (let i = 0; i < 4; i++) expect((await simulate(body.token)).status).toBe(200);
  expect((await simulate(body.token)).status).toBe(429);
});

test("the demo match exists", async () => {
  expect((await request(app).get("/api/matches")).body.matches.map((m: any) => m.id)).toEqual(["demo"]);
});
