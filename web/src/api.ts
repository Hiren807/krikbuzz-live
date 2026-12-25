import type { Ball, scorecard } from "../../src/game";

export type { Ball };
export type Score = ReturnType<typeof scorecard> & { nextOver: { loop: number; innings: number; over: number } };
export interface User { id: number; name: string; role: "fan" | "admin" }
export interface Session { token: string; user: User }
export interface ChatMessage { id: number; name: string; text: string; at: string; bot?: boolean }
export interface Leader { rank: number; userId: number; name: string; points: number; predictions: number }
export interface Prediction { loop: number; innings: number; over: number; bucket: string; points: number | null }

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, options: { token?: string; body?: object } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.body ? "POST" : "GET",
      headers: {
        ...(options.body && { "Content-Type": "application/json" }),
        ...(options.token && { Authorization: `Bearer ${options.token}` }),
      },
      body: options.body && JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(0, "No connection. Check your internet and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "Something went wrong. Try again.");
  return data;
}

// Saved things may be missing or blocked (private browsing), so reading and writing never throws.
export const saved = {
  get<T>(key: string): T | null {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch { /* the app works without it */ }
  },
};
