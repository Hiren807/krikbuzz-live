import { existsSync } from "node:fs";
import { gemini } from "./ai.js";
import { createApp } from "./app.js";
import { seedUser } from "./auth.js";
import { Commentator } from "./commentary.js";
import { connect, migrate } from "./db.js";
import { MatchEngine } from "./engine.js";
import { scriptIndex } from "./game.js";
import { attachHub } from "./hub.js";

if (existsSync(".env")) process.loadEnvFile();

const BALL_EVERY_MS = 2500; // the brief allows at most 3 seconds, so this leaves some room

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error("Set JWT_SECRET to at least 32 characters (see .env.example)");

const db = await connect(process.env.DATABASE_URL);
await migrate(db);
await seedUser(db, "admin", "Admin", process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
// Shared logins for judges, listed in the README. They exist only where DEMO_PASSWORD is set.
await seedUser(db, "fan", "Demo Fan", "fan@example.com", process.env.DEMO_PASSWORD);
await seedUser(db, "admin", "Demo Admin", "admin@example.com", process.env.DEMO_PASSWORD);

const key = process.env.GEMINI_API_KEY?.trim();
const ai = key ? gemini(key, process.env.GEMINI_MODEL || undefined) : null;
if (!ai) console.warn("No GEMINI_API_KEY: using plain commentary, the word filter and keyword answers");
const commentator = new Commentator(db);
await commentator.load();

const demo = new MatchEngine(db, "demo", commentator);
await demo.load();
const engines = new Map([[demo.matchId, demo]]);

const port = Number(process.env.PORT) || 3000;
const server = createApp(db, secret, engines, ai).listen(port, "0.0.0.0", () => console.log(`Krikbuzz Live API on port ${port}`));
const hub = attachHub(server, engines);
demo.start(BALL_EVERY_MS);
if (ai) void commentator.writeAll(ai, scriptIndex(demo.score().loop)); // in the background, never awaited

// Render sends SIGTERM before replacing this server. Finish the current ball, then leave.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    await demo.stop();
    hub.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
