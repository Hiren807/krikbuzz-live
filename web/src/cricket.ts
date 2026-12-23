import type { Ball } from "./api";

export const TEAMS = ["Mumbai Mavericks", "Delhi Dynamos"];
export const OVERS = 5;
export const runs = (b: Ball) => b.runsBat + b.extras;
export const legal = (b: Ball) => b.extraType !== "wide" && b.extraType !== "noball";
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// What goes on the disc for one ball, and how a screen reader says it.
export function mark(b: Ball): { text: string; kind: string; label: string } {
  if (b.wicket) return { text: "W", kind: "wicket", label: "wicket" };
  if (b.extraType === "wide") return { text: "wd", kind: "extra", label: "wide" };
  if (b.extraType === "noball") return { text: "nb", kind: "extra", label: `no-ball, ${count(runs(b), "run")}` };
  if (b.extraType === "bye") return { text: "1b", kind: "extra", label: "bye" };
  if (b.extraType === "legbye") return { text: "1lb", kind: "extra", label: "leg bye" };
  if (b.runsBat === 4) return { text: "4", kind: "four", label: "four" };
  if (b.runsBat === 6) return { text: "6", kind: "six", label: "six" };
  return { text: String(b.runsBat), kind: b.runsBat ? "run" : "dot", label: b.runsBat ? count(b.runsBat, "run") : "no run" };
}

export interface Over { innings: number; over: number; bowler: string; balls: (Ball & { name: string })[] }

// Groups balls into overs and names them the cricket way: 2.4 is the fourth legal ball of the third over.
export function toOvers(balls: Ball[]): Over[] {
  const overs: Over[] = [];
  for (const b of balls) {
    let o = overs.at(-1);
    if (!o || o.innings !== b.innings || o.over !== b.over) overs.push((o = { innings: b.innings, over: b.over, bowler: b.bowler, balls: [] }));
    o.balls.push({ ...b, name: `${b.over - 1}.${o.balls.filter(legal).length + 1}` });
  }
  return overs;
}
