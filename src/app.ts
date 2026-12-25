import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { Ai } from "./ai.js";
import { askRoutes, understand } from "./ask.js";
import { authRouter, requireAdmin, requireUser } from "./auth.js";
import { botReply } from "./bot.js";
import { chatRoutes, rateLimiter } from "./chat.js";
import type { Db } from "./db.js";
import { ballsSince, type MatchEngine } from "./engine.js";
import { predictionRoutes } from "./predictions.js";

// Finds the match in the address, or answers 404 and returns undefined.
export type EngineFor = (req: Request, res: Response) => MatchEngine | undefined;

const simulateBody = z.object({ balls: z.number().int().min(1).max(30).default(1) });

export function createApp(db: Db, secret: string, engines: Map<string, MatchEngine>, ai: Ai | null = null) {
  const app = express();
  const signedIn = requireUser(db, secret);
  app.set("trust proxy", 1); // Render sits in front of us, so this gives the fan's real address
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    // The page may only load our own files, so injected scripts cannot run.
    res.set({
      "Content-Security-Policy": "default-src 'self'; font-src 'self' data:; img-src 'self' data:; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
    });
    next();
  });
  app.use(express.json({ limit: "20kb" }));

  app.get("/api/health", (_req, res) => void res.json({ status: "ok" }));
  app.use("/api/auth", authRouter(db, secret));

  app.get("/api/matches", async (_req, res) => {
    const { rows } = await db.query("SELECT id, team_a, team_b, status FROM matches ORDER BY id");
    res.json({ matches: rows });
  });

  const engineFor: EngineFor = (req: Request, res: Response) => {
    const engine = engines.get(String(req.params.id));
    if (!engine) res.status(404).json({ error: "Match not found" });
    return engine;
  };

  app.get("/api/matches/:id", (req, res) => {
    const engine = engineFor(req, res);
    if (engine) res.json({ id: engine.matchId, score: engine.score() });
  });

  app.get("/api/matches/:id/balls", async (req, res) => {
    const engine = engineFor(req, res);
    if (!engine) return;
    const since = req.query.since ?? "0";
    if (typeof since !== "string" || !/^\d{1,9}$/.test(since)) {
      return void res.status(400).json({ error: "since must be a whole number" });
    }
    res.json({ balls: await ballsSince(db, engine.matchId, Number(since)) });
  });

  predictionRoutes(app, db, signedIn, engineFor);
  const query = understand(ai); // shared, so chat and Ask remember the same questions
  chatRoutes(app, db, signedIn, engineFor, ai, async (name, text, engine) =>
    botReply(name, text, await query(text), engine.currentLoop()));
  askRoutes(app, engineFor, query);

  // Bowls extra balls at once, on top of the automatic ones. The demo admin login is public, so
  // this is limited: nobody can race the match ahead for everyone else.
  const simulateWait = rateLimiter(5, 60_000);
  app.post("/api/matches/:id/simulate", signedIn, requireAdmin, async (req, res) => {
    const engine = engineFor(req, res);
    if (!engine) return;
    const body = simulateBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: "balls must be between 1 and 30" });
    const wait = simulateWait(req.user!.id);
    if (wait > 0) {
      res.set("Retry-After", String(Math.ceil(wait / 1000)));
      return void res.status(429).json({ error: "You can do this 5 times a minute" });
    }
    const before = engine.lastSeq;
    for (let i = 0; i < body.data.balls; i++) await engine.step();
    res.json({ balls: engine.since(before) });
  });

  // The built screens: next to this file when deployed, or in dist/ when running from source.
  const screens = [join(import.meta.dirname, "public"), join(import.meta.dirname, "../dist/public")].find(existsSync);
  if (screens) app.use(express.static(screens));

  app.use((_req, res) => void res.status(404).json({ error: "Not found" }));
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? "Something went wrong" : "Invalid request" });
  });
  return app;
}
