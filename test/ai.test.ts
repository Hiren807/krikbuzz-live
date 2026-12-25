import { PGlite } from "@electric-sql/pglite";
import request from "supertest";
import { beforeEach, expect, test, vi } from "vitest";
import { gemini, type Ai } from "../src/ai.js";
import { createApp } from "../src/app.js";
import { answer, guess, understand, type Query } from "../src/ask.js";
import { Commentator, isGrounded, plainLine } from "../src/commentary.js";
import { migrate, type Db } from "../src/db.js";
import { MatchEngine } from "../src/engine.js";
import { scorecard, scripts, type Ball, type Delivery } from "../src/game.js";

let db: Db;
beforeEach(async () => {
  db = new PGlite() as unknown as Db;
  await migrate(db);
});

const base: Delivery = { innings: 1, over: 1, ball: 1, batter: "Arjun Rane", bowler: "Aditya Gulati", runsBat: 0, extras: 0, extraType: null, wicket: false };
const match = (script = 0, upTo = Infinity) => scripts[script].slice(0, upTo).map((d, i) => ({ ...d, seq: i + 1, loop: script + 1 })) as Ball[];
const q = (topic: Query["topic"], rest: Partial<Query> = {}): Query => ({ topic, player: "none", team: "none", over: 0, ...rest });

test("commentary that invents anything is rejected", () => {
  const four = { ...base, runsBat: 4 };
  expect(isGrounded("Rane finds the boundary off Gulati, four runs!", four)).toBe(true);
  expect(isGrounded("Rane launches it for six!", four)).toBe(false);
  expect(isGrounded("Rane moves to 48 with that four!", four)).toBe(false);
  expect(isGrounded("Shetty applauds as Rane hits four!", four)).toBe(false);
  expect(isGrounded("Gulati strikes, Rane is out!", four)).toBe(false);
  expect(isGrounded("Rane drives Gulati for four!", four)).toBe(false); // the shot is not in the data
  expect(isGrounded("Four through the covers for Rane!", four)).toBe(false);
  const wicket = { ...base, wicket: true };
  expect(isGrounded("Gulati strikes, Rane is out!", wicket)).toBe(true);
  expect(isGrounded("Rane is out, caught at slip!", wicket)).toBe(false);
  expect(isGrounded("What a delivery from Gulati!", wicket)).toBe(false); // hides the wicket
  expect(isGrounded("Gulati sprays it wide.", { ...base, extras: 1, extraType: "wide" })).toBe(true);
  expect(isGrounded("Gulati sprays it wide.", base)).toBe(false);
});

test("a slow or broken AI never delays a ball", async () => {
  const commentator = new Commentator(db);
  const engine = new MatchEngine(db, "demo", commentator);
  await engine.load();
  void commentator.write(() => new Promise(() => {}), 0); // an AI that never answers
  await engine.step();
  expect(engine.since(0)[0]).toMatchObject({ commentary: plainLine(scripts[0][0]), byAi: false });
});

test("AI lines are stored, survive a restart, and bad ones are asked for again", async () => {
  const good = (d: Delivery) => {
    if (d.wicket) return "Out! A big moment.";
    if (d.extraType === "wide") return "That is a wide.";
    if (d.extraType === "noball") return "That is a no-ball.";
    if (d.extraType) return "They sneak a bye.";
    return "Good contest between bat and ball.";
  };
  const asked: number[] = [];
  const ai: Ai = async ({ input }) => {
    const balls = [...input.matchAll(/^Ball (\d+):/gm)].map((m) => Number(m[1]));
    asked.push(balls.length);
    // The first time, ball 0 gets an invented number.
    return { lines: balls.map((ball) => ({ ball, line: ball === 0 && asked.length === 1 ? "He now has 99!" : good(scripts[0][ball]) })) };
  };
  const first = new Commentator(db);
  await first.write(ai, 0);
  expect(first.missing(0)).toEqual([0]);
  await first.write(ai, 0);
  expect(asked).toEqual([scripts[0].length, 1]);

  // A stored line that a stricter check now rejects is replaced for good.
  await db.query("UPDATE commentary SET line = 'Driven through the covers!' WHERE position = 5");
  const stricter = new Commentator(db);
  await stricter.load();
  expect(stricter.missing(0)).toEqual([5]);
  await stricter.write(ai, 0);

  const restarted = new Commentator(db);
  await restarted.load();
  expect(restarted.missing(0)).toEqual([]);
  const engine = new MatchEngine(db, "demo", restarted);
  await engine.load();
  await engine.step();
  const again = new MatchEngine(db, "demo", restarted);
  await again.load();
  expect(again.since(0)[0]).toMatchObject({ commentary: good(scripts[0][0]), byAi: true });
});

test("answers use the real numbers", () => {
  const balls = match();
  const card = scorecard(balls);
  const batters = card.innings.flatMap((i) => i.batters);
  const best = batters.reduce((a, b) => (b.runs > a.runs ? b : a));
  expect(answer(q("top_scorer"), balls)).toContain(`${best.runs} runs`);
  expect(answer(q("top_scorer"), balls)).toContain(best.name);
  expect(answer(q("target"), balls)).toContain(`target was ${card.target}`);
  expect(answer(q("player", { player: best.name }), balls)).toContain(`${best.runs} runs from ${best.balls} balls`);
  expect(answer(q("score", { team: "Delhi Dynamos" }), balls)).toContain(`${card.innings[1].runs}/${card.innings[1].wickets}`);
});

test("it says so when the data cannot answer", () => {
  expect(answer(q("unanswerable"), match())).toContain("can only answer from this match");
  expect(answer(q("target"), match(0, 5))).toContain("no target yet");
  expect(answer(q("score", { team: "Delhi Dynamos" }), match(0, 5))).toContain("not batted yet");
  expect(answer(q("player", { player: "Zaid Qureshi" }), match(0, 5))).toContain("not batted or bowled yet");
  expect(answer(q("over", { over: 4 }), match(0, 5))).toContain("has not been bowled");
  expect(answer(q("score"), [])).toContain("not started");
});

test("every topic reads properly at every point of every match", () => {
  const topics = ["score", "run_rate", "target", "result", "top_scorer", "top_wicket_taker", "player", "most_sixes", "most_fours", "extras", "over", "last_ball", "unanswerable"] as const;
  for (let script = 0; script < scripts.length; script++) {
    for (let n = 1; n <= scripts[script].length; n++) {
      const balls = match(script, n);
      for (const topic of topics) {
        for (const team of ["none", "Mumbai Mavericks", "Delhi Dynamos"]) {
          const text = answer(q(topic, { team, player: "Arjun Rane" }), balls);
          expect(text).toMatch(/[.?"]$/);
          expect(text).not.toMatch(/undefined|NaN|null|Infinity|\b1 (runs|balls|wickets|extras|sixes|fours)\b/);
        }
      }
    }
  }
});

test("without the AI, common questions still work", () => {
  const topics = {
    "Who is the top scorer?": "top_scorer", "how many runs needed": "target", "what's the score": "score",
    "who has the most wickets?": "top_wicket_taker", "How is Kabir doing?": "player", "runs in over 3?": "over",
    "who will win?": "unanswerable", "tell me a joke": "unanswerable",
  };
  for (const [question, topic] of Object.entries(topics)) expect(guess(question).topic).toBe(topic);
});

test("the same question is only sent to the AI once, and nonsense replies fall back", async () => {
  const ai = vi.fn<Ai>().mockResolvedValue(q("top_scorer"));
  const ask = understand(ai);
  await ask("Who is the top scorer?");
  await ask("who is the TOP scorer");
  expect(ai).toHaveBeenCalledTimes(1);
  expect((await understand(async () => ({ topic: "hack" }))("what is the target?")).topic).toBe("target");
});

test("ask and moderation work over HTTP, and chat survives the AI failing", async () => {
  let fail = false;
  const ai: Ai = async ({ instructions, input }) => {
    if (fail) throw new Error("down");
    return instructions.includes("moderate") ? { block: input.includes("worthless") } : q("score");
  };
  const engine = new MatchEngine(db, "demo", new Commentator(db));
  await engine.load();
  await engine.step();
  const app = createApp(db, "test-secret-that-is-at-least-32-chars", new Map([["demo", engine]]), ai);
  const ask = await request(app).post("/api/matches/demo/ask").send({ question: "score?" });
  expect(ask.body).toEqual({ answer: expect.stringContaining("Mumbai Mavericks are 2/0") });
  expect((await request(app).post("/api/matches/demo/ask").send({})).status).toBe(400);

  const { body } = await request(app).post("/api/auth/signup").send({ email: "a@example.com", password: "password123", name: "A" });
  const chat = (text: string) => request(app).post("/api/matches/demo/chat").set("Authorization", `Bearer ${body.token}`).send({ text });
  expect((await chat("you are worthless")).status).toBe(422);
  expect((await chat("great over")).status).toBe(201);
  fail = true;
  expect((await chat("still here")).status).toBe(201);
  await vi.waitFor(async () => {
    const { messages } = (await request(app).get("/api/matches/demo/chat")).body;
    expect(messages.filter((m: any) => m.bot)).toHaveLength(2); // the bot still replies without the AI
  });
  expect((await chat("you idiot")).status).toBe(422);
});

test("the Gemini client reads replies and backs off after a 429", async () => {
  const reply = { candidates: [{ content: { parts: [{ text: "hmm", thought: true }, { text: '{"block":' }, { text: "true}" }] } }] };
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(reply))
    .mockResolvedValueOnce(new Response("slow down", { status: 429 }));
  const ai = gemini("key", undefined, send);
  const ask = () => ai({ instructions: "", input: "", schema: {}, timeoutMs: 1000 });
  expect(await ask()).toEqual({ block: true });
  await expect(ask()).rejects.toThrow("429");
  await expect(ask()).rejects.toThrow("paused");
  expect(send).toHaveBeenCalledTimes(2);
});
