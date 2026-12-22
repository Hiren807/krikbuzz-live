import type { Express, RequestHandler } from "express";
import { z } from "zod";
import type { EngineFor } from "./app.js";
import type { Db } from "./db.js";

const chatBody = z.object({ text: z.string().trim().min(1).max(280) });

const LIMIT = 5;
const WINDOW_MS = 10_000;

// Remembers when each fan last posted. Returns 0 if they may post, or how many ms to wait.
export function rateLimiter(now: () => number = Date.now) {
  const history = new Map<number, number[]>();
  return (userId: number): number => {
    const time = now();
    if (history.size > 1000) {
      for (const [id, times] of history) if (time - times.at(-1)! >= WINDOW_MS) history.delete(id);
    }
    const recent = (history.get(userId) ?? []).filter((t) => time - t < WINDOW_MS);
    if (recent.length >= LIMIT) return recent[0] + WINDOW_MS - time;
    history.set(userId, [...recent, time]);
    return 0;
  };
}

// A quick first check for obvious abuse. AI moderation will handle what a word list cannot.
const BLOCKED = new RegExp(
  `\\b(${["fuck\\w*", "motherfuck\\w*", "shit", "bitch\\w*", "bastards?", "assholes?", "idiots?", "morons?", "chutiy\\w*", "madarchod\\w*", "bh?enchod\\w*", "harami", "gaandu?", "kill yourself"].join("|")})\\b`,
);
export function isAbusive(text: string) {
  const plain = text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const letters = plain.replace(/[013457@$!]/g, (c) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" })[c]!);
  // Check with repeated letters squeezed too, so "fuuuck" is caught.
  return [plain, letters, letters.replace(/(.)\1+/g, "$1")].some((version) => BLOCKED.test(version));
}

export function chatRoutes(app: Express, db: Db, signedIn: RequestHandler, engineFor: EngineFor) {
  const waitFor = rateLimiter();

  app.get("/api/matches/:id/chat", async (req, res) => {
    const engine = engineFor(req, res);
    if (!engine) return;
    const { rows } = await db.query(
      `SELECT c.id, u.name, c.text, c.created_at AS at FROM chat_messages c JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT 50`,
      [engine.matchId],
    );
    res.json({ messages: rows.reverse() });
  });

  app.post("/api/matches/:id/chat", signedIn, async (req, res) => {
    const engine = engineFor(req, res);
    if (!engine) return;
    const body = chatBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "Messages must be 1 to 280 characters" });

    // The limit comes before moderation, so a spammer cannot use up our AI quota.
    const wait = waitFor(req.user!.id);
    if (wait > 0) {
      res.set("Retry-After", String(Math.ceil(wait / 1000)));
      return void res.status(429).json({ error: "Slow down: 5 messages every 10 seconds" });
    }
    if (isAbusive(body.data.text)) {
      return void res.status(422).json({ error: "That message breaks the chat rules" });
    }

    const { rows } = await db.query(
      "INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, text, created_at AS at",
      [engine.matchId, req.user!.id, body.data.text],
    );
    const message = { id: rows[0].id, name: req.user!.name, text: rows[0].text, at: rows[0].at };
    engine.publish({ type: "chat", message });
    res.status(201).json({ message });
  });
}
