import { existsSync } from "node:fs";
import { createApp } from "./app.js";
import { seedAdmin } from "./auth.js";
import { connect, migrate } from "./db.js";
import { MatchEngine } from "./engine.js";
import { attachHub } from "./hub.js";

if (existsSync(".env")) process.loadEnvFile();

const BALL_EVERY_MS = 2500; // the brief allows at most 3 seconds, so this leaves some room

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error("Set JWT_SECRET to at least 32 characters (see .env.example)");

const db = await connect(process.env.DATABASE_URL);
await migrate(db);
await seedAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

const demo = new MatchEngine(db, "demo");
await demo.load();
const engines = new Map([[demo.matchId, demo]]);

const port = Number(process.env.PORT) || 3000;
const server = createApp(db, secret, engines).listen(port, () => console.log(`Krikbuzz Live API on port ${port}`));
const hub = attachHub(server, engines);
demo.start(BALL_EVERY_MS);

// Render sends SIGTERM before replacing this server. Finish the current ball, then leave.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    await demo.stop();
    hub.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
