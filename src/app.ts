import express, { type NextFunction, type Request, type Response } from "express";
import { authRouter, requireAdmin, requireUser } from "./auth.js";
import type { Db } from "./db.js";

export function createApp(db: Db, secret: string) {
  const app = express();
  const signedIn = requireUser(db, secret);
  app.use(express.json({ limit: "20kb" }));

  app.get("/api/health", (_req, res) => void res.json({ status: "ok" }));
  app.use("/api/auth", authRouter(db, secret));

  app.get("/api/matches", async (_req, res) => {
    const { rows } = await db.query("SELECT id, team_a, team_b, status FROM matches ORDER BY id");
    res.json({ matches: rows });
  });

  // Day 2 replaces this body with the ball simulator. The admin check is already real.
  app.post("/api/matches/:id/simulate", signedIn, requireAdmin, (_req, res) => {
    res.status(501).json({ error: "Simulator not built yet" });
  });

  app.use((_req, res) => void res.status(404).json({ error: "Not found" }));
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? "Something went wrong" : "Invalid request" });
  });
  return app;
}
