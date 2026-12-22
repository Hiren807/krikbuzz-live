import type { Express, RequestHandler } from "express";
import { z } from "zod";
import type { EngineFor } from "./app.js";
import type { Db } from "./db.js";
import { nextOver, overPosition, OVERS, progress, runsOf, type Ball } from "./game.js";

export const BUCKETS = ["0-5", "6-10", "11+"] as const;
const predictionBody = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(OVERS),
  bucket: z.enum(BUCKETS),
});

const bucketIndex = (runs: number) => (runs <= 5 ? 0 : runs <= 10 ? 1 : 2);

// 10 points for the right bucket, 3 for the one beside it, 0 otherwise.
export function pointsFor(bucket: string, runs: number) {
  return [10, 3, 0][Math.abs(BUCKETS.indexOf(bucket as any) - bucketIndex(runs))];
}

// Which playing of the match (loop) does this over belong to? null means it has started: too late.
export function openLoop(balls: Ball[], innings: number, over: number): number | null {
  const { loop, closed } = progress(balls);
  if (overPosition(innings, over) > closed) return loop;
  // Once the last over has begun, the next over to predict is the first of the next match.
  const next = nextOver(balls);
  return next.loop > loop && innings === 1 && over === 1 ? next.loop : null;
}

// Scores every finished over that still has unscored predictions. Safe to run twice: scored rows
// are skipped. It also catches up on anything missed because the server stopped.
export async function settle(db: Db, matchId: string, balls: Ball[]): Promise<boolean> {
  const last = balls.at(-1);
  const now = progress(balls.filter((b) => b.loop === last?.loop));
  if (!now.overDone) return false;
  const { rows } = await db.query(
    "SELECT DISTINCT loop, innings, over FROM predictions WHERE match_id = $1 AND points IS NULL", [matchId],
  );
  let changed = false;
  for (const { loop, innings, over } of rows) {
    if (loop > now.loop || (loop === now.loop && overPosition(innings, over) > now.closed)) continue;
    const bowled = balls.filter((b) => b.loop === loop && b.innings === innings && b.over === over);
    const runs = bowled.reduce((sum, b) => sum + runsOf(b), 0);
    // An over that never happened (all out, or the target was reached) scores nobody any points.
    const points = BUCKETS.map((bucket) => (bowled.length ? pointsFor(bucket, runs) : 0));
    await db.query(
      `UPDATE predictions SET points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
       WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over = $4 AND points IS NULL`,
      [matchId, loop, innings, over, ...points],
    );
    changed = true;
  }
  return changed;
}

export async function leaderboard(db: Db, matchId: string) {
  const { rows } = await db.query(
    `SELECT u.id AS "userId", u.name, SUM(p.points)::int AS points, COUNT(*)::int AS predictions
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.points IS NOT NULL
     GROUP BY u.id, u.name ORDER BY points DESC, predictions, u.id LIMIT 50`,
    [matchId],
  );
  return rows.map((row, i) => ({ rank: i + 1, ...row }));
}

export function predictionRoutes(app: Express, db: Db, signedIn: RequestHandler, engineFor: EngineFor) {
  app.post("/api/matches/:id/predictions", signedIn, async (req, res) => {
    const engine = engineFor(req, res);
    if (!engine) return;
    const body = predictionBody.safeParse(req.body);
    if (!body.success) {
      return void res.status(400).json({ error: `Send innings (1-2), over (1-${OVERS}) and bucket (${BUCKETS.join(", ")})` });
    }
    const { innings, over, bucket } = body.data;
    const outcome = await engine.exclusive(async () => {
      const loop = openLoop(engine.currentLoop(), innings, over);
      if (loop === null) return "locked";
      // The database checks both rules again: the over has no balls, and the primary key
      // allows one prediction per fan per over even if two requests arrive together.
      const { rows } = await db.query(
        `INSERT INTO predictions (match_id, user_id, loop, innings, over, bucket)
         SELECT $1::text, $2::int, $3::int, $4::int, $5::int, $6::text
         WHERE NOT EXISTS (SELECT 1 FROM balls WHERE match_id = $1 AND loop = $3 AND innings = $4 AND over = $5)
         ON CONFLICT DO NOTHING RETURNING innings, over, bucket, points`,
        [engine.matchId, req.user!.id, loop, innings, over, bucket],
      );
      return rows[0] ?? "duplicate";
    });
    if (outcome === "locked") return void res.status(409).json({ error: "That over has already started" });
    if (outcome === "duplicate") return void res.status(409).json({ error: "You already predicted that over" });
    res.status(201).json({ prediction: outcome });
  });

  app.get("/api/matches/:id/predictions", signedIn, async (req, res) => {
    const engine = engineFor(req, res);
    if (!engine) return;
    const { rows } = await db.query(
      `SELECT loop, innings, over, bucket, points FROM predictions WHERE match_id = $1 AND user_id = $2
       ORDER BY loop DESC, innings DESC, over DESC LIMIT 20`,
      [engine.matchId, req.user!.id],
    );
    res.json({ predictions: rows });
  });

  app.get("/api/matches/:id/leaderboard", async (req, res) => {
    const engine = engineFor(req, res);
    if (engine) res.json({ leaderboard: await leaderboard(db, engine.matchId) });
  });
}
