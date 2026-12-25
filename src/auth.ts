import bcrypt from "bcryptjs";
import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { Db } from "./db.js";

export interface User { id: number; email: string; name: string; role: "fan" | "admin" }

declare global {
  namespace Express { interface Request { user?: User } }
}

// bcrypt only reads the first 72 bytes, so longer passwords are refused, not silently cut.
const password = z.string().min(8).refine((p) => Buffer.byteLength(p) <= 72, "Password is too long");
const email = z.string().trim().toLowerCase().pipe(z.email());
const signupBody = z.object({ email, password, name: z.string().trim().min(1).max(60) });
const loginBody = z.object({ email, password: z.string() });

// Compared against when the email is unknown, so both failures take similar time.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

export function authRouter(db: Db, secret: string): Router {
  const router = Router();
  const reply = (user: User) => ({
    token: jwt.sign({}, secret, { subject: String(user.id), expiresIn: "7d", algorithm: "HS256" }),
    user,
  });

  router.post("/signup", async (req, res) => {
    const body = signupBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: body.error.issues[0].message });
    const hash = await bcrypt.hash(body.data.password, 10);
    // role is not read from the request, so nobody can sign up as an admin.
    const { rows } = await db.query(
      `INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
      [body.data.email, hash, body.data.name],
    );
    if (!rows[0]) return void res.status(409).json({ error: "Email already registered" });
    res.status(201).json(reply(rows[0]));
  });

  router.post("/login", async (req, res) => {
    const body = loginBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "Email and password are required" });
    const { rows } = await db.query("SELECT * FROM users WHERE email = $1", [body.data.email]);
    const ok = await bcrypt.compare(body.data.password, rows[0]?.password_hash ?? DUMMY_HASH);
    if (!rows[0] || !ok) return void res.status(401).json({ error: "Wrong email or password" });
    const { id, name, role } = rows[0];
    res.json(reply({ id, email: rows[0].email, name, role }));
  });

  return router;
}

// The token only says who you are. The role comes from the database on every request,
// so removing someone's admin role works at once, not when their token expires.
export function requireUser(db: Db, secret: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    let id: number;
    try {
      id = Number(jwt.verify(token ?? "", secret, { algorithms: ["HS256"] }).sub);
    } catch {
      return void res.status(401).json({ error: "Log in first" });
    }
    const { rows } = await db.query("SELECT id, email, name, role FROM users WHERE id = $1", [id]);
    if (!rows[0]) return void res.status(401).json({ error: "Log in first" });
    req.user = rows[0];
    next();
  };
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") return void res.status(403).json({ error: "Admins only" });
  next();
}

// Creates or updates an account from the server's own settings. This is the only way to become an admin.
export async function seedUser(db: Db, role: User["role"], name: string, userEmail?: string, userPassword?: string) {
  if (!userEmail || !userPassword) return;
  const hash = await bcrypt.hash(password.parse(userPassword), 10);
  await db.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash`,
    [email.parse(userEmail), hash, name, role],
  );
}
