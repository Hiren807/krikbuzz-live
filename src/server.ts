import { existsSync } from "node:fs";
import { createApp } from "./app.js";
import { seedAdmin } from "./auth.js";
import { connect, migrate } from "./db.js";

if (existsSync(".env")) process.loadEnvFile();

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error("Set JWT_SECRET to at least 32 characters (see .env.example)");

const db = await connect(process.env.DATABASE_URL);
await migrate(db);
await seedAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

const port = Number(process.env.PORT) || 3000;
createApp(db, secret).listen(port, () => console.log(`Krikbuzz Live API on port ${port}`));
