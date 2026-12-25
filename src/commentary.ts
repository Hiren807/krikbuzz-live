import { z } from "zod";
import type { Ai } from "./ai.js";
import type { Db } from "./db.js";
import { runsOf, scriptIndex, scripts, TEAMS, type Delivery } from "./game.js";

// What happened, in plain words, from the ball data alone. Used as the AI's input and as the
// line fans see if the AI has not written one.
export function describe(d: Delivery): string {
  if (d.wicket) return "WICKET, the batter is out";
  if (d.extraType === "wide") return "wide, 1 extra run";
  if (d.extraType === "noball") return `no-ball, 1 extra run plus ${d.runsBat} off the bat`;
  if (d.extraType === "bye") return "1 bye";
  if (d.extraType === "legbye") return "1 leg bye";
  if (d.runsBat === 4) return "FOUR";
  if (d.runsBat === 6) return "SIX";
  if (d.runsBat === 0) return "no run";
  return `${d.runsBat} run${d.runsBat > 1 ? "s" : ""}`;
}
export const plainLine = (d: Delivery) => `${d.bowler} to ${d.batter}: ${describe(d)}.`;

const PLAYERS = TEAMS.flatMap((t) => t.players);
const WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6 };

const SHOTS_AND_PLACES =
  /\b(driv(e|es|en|ing)|drove|cut(s|ting)?|pull(s|ed|ing)?|hook(s|ed)?|sweeps?|swept|flick(s|ed)?|glanc(e|es|ed)|loft(s|ed)?|punch(es|ed)?|covers?|mid[- ]?(on|off|wicket)|long[- ]?(on|off)|point|square|slips?|gully|fine leg|third man|ropes?|yorker|bouncer|full toss|crowd|stands)\b/;

// The guard against invented facts. A line is thrown away if it names anyone who was not involved,
// gives a number that is not in the ball, or claims something the data does not say.
export function isGrounded(line: string, d: Delivery): boolean {
  if (line.length < 5 || line.length > 160) return false;
  const others = PLAYERS.filter((p) => p !== d.batter && p !== d.bowler).flatMap((p) => p.split(" "));
  if (others.some((name) => new RegExp(`\\b${name}\\b`).test(line))) return false;

  const text = line.toLowerCase();
  const allowed = [d.runsBat, runsOf(d)];
  const numbers = [...text.matchAll(/\d+/g)].map((m) => Number(m[0]));
  for (const [word, value] of Object.entries(WORDS)) if (new RegExp(`\\b${word}\\b`).test(text)) numbers.push(value);
  if (/\bsingle\b/.test(text)) numbers.push(1);
  if (numbers.some((n) => !allowed.includes(n))) return false;

  const says = (pattern: RegExp) => pattern.test(text);
  if (says(/\bboundar(y|ies)\b/) && d.runsBat < 4) return false;
  if (says(/\bmaximum\b/) && d.runsBat !== 6) return false;
  if (says(/\b(out|wicket|dismissed|departs|gone)\b/) !== d.wicket) return false;
  // The data never says how a wicket fell, so naming a way would be made up.
  if (says(/\b(caught|catch|lbw|stump(s|ed)?|run out|clean bowled|edged?)\b/)) return false;
  // Nor does it say which shot was played, where the ball went, or what kind of ball it was.
  if (says(SHOTS_AND_PLACES)) return false;
  if (says(/\bwide\b/) !== (d.extraType === "wide")) return false;
  if (says(/\bno[- ]ball\b/) !== (d.extraType === "noball")) return false;
  if (says(/\bbyes?\b/) !== (d.extraType === "bye" || d.extraType === "legbye")) return false;
  return true;
}

const INSTRUCTIONS = `You write live cricket commentary. For each ball, write one lively line of at most 18 words.
Use only the facts given for that ball: the bowler, the batter and what happened.
Never mention the score, other players, field positions, the shot played, the crowd, or how a wicket fell.
Always say clearly what happened: use the word "out" for a wicket, "wide" for a wide, "no-ball", "bye" or "leg bye".
Never use those words for any other ball. Vary the wording. Return one line for every ball number.`;

const SCHEMA = {
  type: "object",
  required: ["lines"],
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        required: ["ball", "line"],
        properties: { ball: { type: "integer" }, line: { type: "string" } },
      },
    },
  },
};
const replyShape = z.object({ lines: z.array(z.object({ ball: z.number().int(), line: z.string() })) });

// The demo rotates through a fixed set of matches, so one AI request can write a whole match
// ahead of time. Lines are stored and reused: bowling a ball never waits for the AI.
export class Commentator {
  private lines = scripts.map(() => new Map<number, string>());

  constructor(private db: Db) {}

  async load() {
    const { rows } = await this.db.query("SELECT script, position, line FROM commentary");
    // Checked again on the way in, in case the matches changed since the line was written.
    for (const r of rows) this.keep(r.script, r.position, r.line);
  }

  private keep(script: number, position: number, line: string) {
    const delivery = scripts[script]?.[position];
    if (!delivery || !isGrounded(line, delivery)) return false;
    this.lines[script].set(position, line);
    return true;
  }

  lineFor(loop: number, position: number, delivery: Delivery) {
    const line = this.lines[scriptIndex(loop)].get(position);
    return { commentary: line ?? plainLine(delivery), byAi: line !== undefined };
  }

  missing(script: number) {
    return scripts[script].map((_, i) => i).filter((i) => !this.lines[script].has(i));
  }

  async write(ai: Ai, script: number) {
    const positions = this.missing(script);
    if (!positions.length) return;
    const input = positions.map((i) => {
      const d = scripts[script][i];
      return `Ball ${i}: ${d.bowler} to ${d.batter}, ${describe(d)}`;
    }).join("\n");
    const { lines } = replyShape.parse(await ai({ instructions: INSTRUCTIONS, input, schema: SCHEMA, timeoutMs: 60_000 }));
    for (const { ball, line } of lines) {
      const text = line.trim();
      if (!positions.includes(ball) || !this.keep(script, ball, text)) continue;
      await this.db.query(
        "INSERT INTO commentary (script, position, line) VALUES ($1, $2, $3) ON CONFLICT (script, position) DO UPDATE SET line = EXCLUDED.line", [script, ball, text],
      );
    }
  }

  // Runs in the background. Rejected lines are asked for again, up to three rounds. If the AI is
  // busy, the same match is tried again a few times before moving on.
  async writeAll(ai: Ai, firstScript: number, gapMs = 15_000, retryMs = 90_000) {
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms).unref());
    for (let round = 1; round <= 3; round++) {
      for (let i = 0; i < scripts.length; i++) {
        const script = (firstScript + i) % scripts.length;
        if (!this.missing(script).length) continue;
        for (let attempt = 1; attempt <= 5; attempt++) {
          try {
            await this.write(ai, script);
            await pause(gapMs);
            break;
          } catch (err: any) {
            console.error("Commentary not written yet:", err.message);
            await pause(retryMs);
          }
        }
      }
    }
    const missing = scripts.reduce((sum, _, i) => sum + this.missing(i).length, 0);
    console.log(`AI commentary ready. Balls using the plain line: ${missing}`);
  }
}
