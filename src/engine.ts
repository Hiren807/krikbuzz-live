import type { Commentator } from "./commentary.js";
import type { Db } from "./db.js";
import { nextOver, scorecard, scriptFor, type Ball } from "./game.js";
import { leaderboard, settle } from "./predictions.js";

// About 80 minutes of balls. Older ones are deleted to stay inside the free 500 MB database.
export const KEEP = 2000;

export interface Message { type: "ball" | "score" | "leaderboard" | "chat"; [key: string]: unknown }

const toBall = (r: any): Ball => ({
  seq: r.seq, loop: r.loop, innings: r.innings, over: r.over, ball: r.ball,
  batter: r.batter, bowler: r.bowler, runsBat: r.runs_bat, extras: r.extras,
  extraType: r.extra_type, wicket: r.wicket,
  commentary: r.commentary ?? undefined, byAi: r.by_ai,
});

export async function ballsSince(db: Db, matchId: string, since: number): Promise<Ball[]> {
  const { rows } = await db.query(
    `SELECT * FROM (SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq DESC LIMIT $3) newest ORDER BY seq`,
    [matchId, since, KEEP],
  );
  return rows.map(toBall);
}

// Bowls the match one ball at a time. The database is the truth; `recent` is a copy for fast replay.
export class MatchEngine {
  private recent: Ball[] = [];
  private listeners: ((message: Message) => void)[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private db: Db, readonly matchId: string, private commentator: Commentator) {}

  async load() {
    this.recent = await ballsSince(this.db, this.matchId, 0);
  }

  get lastSeq() {
    return this.recent.at(-1)?.seq ?? 0;
  }

  onMessage(listener: (message: Message) => void) {
    this.listeners.push(listener);
  }

  // Everything fans see live (balls, score, leaderboard, chat) goes out through here.
  publish(message: Message) {
    for (const listener of this.listeners) listener({ matchId: this.matchId, ...message });
  }

  since(seq: number) {
    return this.recent.filter((b) => b.seq > seq);
  }

  score() {
    const balls = this.currentLoop();
    const { innings, over } = nextOver(balls);
    return { ...scorecard(balls), nextOver: { innings, over } };
  }

  currentLoop() {
    const loop = this.recent.at(-1)?.loop;
    return this.recent.filter((b) => b.loop === loop);
  }

  // The script is fixed, so the balls already stored tell us which one comes next, even after a restart.
  private nextBall(): Ball {
    let loop = this.recent.at(-1)?.loop ?? 1;
    let position = this.currentLoop().length;
    if (position >= scriptFor(loop).length) [loop, position] = [loop + 1, 0];
    const delivery = scriptFor(loop)[position];
    return { ...delivery, seq: this.lastSeq + 1, loop, ...this.commentator.lineFor(loop, position, delivery) };
  }

  // Jobs run one after another. While a prediction is being saved, no ball can be bowled,
  // so an over cannot start between "is it still open?" and "save it".
  exclusive<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job);
    this.queue = run.catch(() => {});
    return run;
  }

  step(): Promise<void> {
    return this.exclusive(() => this.bowl());
  }

  private async bowl() {
    const b = this.nextBall();
    // Save first, then tell the fans: nobody ever sees a ball that a reconnect could not find.
    const { rows } = await this.db.query(
      `INSERT INTO balls (match_id, seq, loop, innings, over, ball, batter, bowler, runs_bat, extras, extra_type, wicket, commentary, by_ai)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (match_id, seq) DO NOTHING RETURNING seq`,
      [this.matchId, b.seq, b.loop, b.innings, b.over, b.ball, b.batter, b.bowler, b.runsBat, b.extras, b.extraType, b.wicket, b.commentary, b.byAi],
    );
    // No row back means another copy of the server bowled this seq first (it happens briefly
    // during a deploy). Take its balls from the database instead of inventing our own.
    const fresh = rows[0] ? [b] : await ballsSince(this.db, this.matchId, this.lastSeq);
    for (const ball of fresh) {
      this.recent.push(ball);
      this.publish({ type: "ball", ...ball });
      this.publish({ type: "score", ...this.score() });
    }
    if (this.recent.length > KEEP) this.recent = this.recent.slice(-KEEP);
    if (b.seq % 100 === 0) {
      await this.db.query("DELETE FROM balls WHERE match_id = $1 AND seq <= $2", [this.matchId, this.lastSeq - KEEP]);
    }
    // If scoring fails, the match goes on. Those predictions are picked up after the next over.
    await this.scorePredictions().catch((err) => console.error("Predictions not scored yet:", err.message));
  }

  private async scorePredictions() {
    if (await settle(this.db, this.matchId, this.recent)) {
      this.publish({ type: "leaderboard", leaderboard: await leaderboard(this.db, this.matchId) });
    }
  }

  start(intervalMs: number) {
    this.running = true;
    const tick = async () => {
      const began = Date.now();
      await this.step().catch((err) => console.error("Ball not bowled, will retry:", err.message));
      // Subtract the time the ball took, so a slow database does not slow the match down.
      if (this.running) this.timer = setTimeout(tick, Math.max(0, intervalMs - (Date.now() - began)));
    };
    this.timer = setTimeout(tick, 0);
  }

  async stop() {
    this.running = false;
    clearTimeout(this.timer);
    await this.queue;
  }
}
