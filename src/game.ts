// Cricket rules only: no database, no network. Everything here is a pure function.

export type ExtraType = "wide" | "noball" | "bye" | "legbye";

export interface Delivery {
  innings: number; // 1 or 2
  over: number; // 1 is the first over
  ball: number; // delivery number in the over, wides and no-balls included
  batter: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: boolean;
}

export interface Ball extends Delivery {
  seq: number;
  loop: number;
  commentary?: string;
  byAi?: boolean; // false when the plain line was used because no AI line was ready
}

export const OVERS = 5;
export const SCRIPTS = 20; // different matches before the demo repeats itself

export const TEAMS = [
  { name: "Mumbai Mavericks", players: ["Arjun Rane", "Kabir Shetty", "Rohan Desai", "Vihaan Kulkarni", "Neel Sawant", "Ishaan Pathak", "Dev Bhosale", "Yash Gokhale", "Omkar Naik", "Tejas More", "Sahil Jadhav"] },
  { name: "Delhi Dynamos", players: ["Aarav Khanna", "Karan Malhotra", "Dhruv Bedi", "Nikhil Tandon", "Reyansh Sethi", "Manav Chopra", "Aditya Gulati", "Parth Ahuja", "Harsh Bhatia", "Lakshay Dua", "Zaid Qureshi"] },
];

// A wide or no-ball must be bowled again, so it does not count towards the over.
export const isLegal = (d: Delivery) => d.extraType !== "wide" && d.extraType !== "noball";
export const runsOf = (d: Delivery) => d.runsBat + d.extras;

// A small seeded random generator (mulberry32): the same seed always gives the same match.
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Outcome = Pick<Delivery, "runsBat" | "extras" | "extraType" | "wicket">;
const OUTCOMES: [weight: number, outcome: Outcome][] = [
  [26, { runsBat: 0, extras: 0, extraType: null, wicket: false }],
  [31, { runsBat: 1, extras: 0, extraType: null, wicket: false }],
  [8, { runsBat: 2, extras: 0, extraType: null, wicket: false }],
  [1, { runsBat: 3, extras: 0, extraType: null, wicket: false }],
  [13, { runsBat: 4, extras: 0, extraType: null, wicket: false }],
  [7, { runsBat: 6, extras: 0, extraType: null, wicket: false }],
  [6, { runsBat: 0, extras: 0, extraType: null, wicket: true }],
  [4, { runsBat: 0, extras: 1, extraType: "wide", wicket: false }],
  [1, { runsBat: 1, extras: 1, extraType: "noball", wicket: false }],
  [1, { runsBat: 0, extras: 1, extraType: "bye", wicket: false }],
  [2, { runsBat: 0, extras: 1, extraType: "legbye", wicket: false }],
];
const TOTAL_WEIGHT = OUTCOMES.reduce((sum, [weight]) => sum + weight, 0);

function pick(roll: number): Outcome {
  let left = roll * TOTAL_WEIGHT;
  for (const [weight, outcome] of OUTCOMES) if ((left -= weight) < 0) return outcome;
  return OUTCOMES[0][1];
}

function playMatch(seed: number): Delivery[] {
  const next = random(seed);
  const match: Delivery[] = [];
  let target = Infinity;

  for (const innings of [1, 2]) {
    const batting = TEAMS[innings - 1].players;
    const bowlers = TEAMS[2 - innings].players.slice(-OVERS); // one over each
    let [striker, other, nextBatter] = [0, 1, 2];
    let [runs, wickets] = [0, 0];
    const finished = () => wickets === 10 || runs >= target;

    for (let over = 1; over <= OVERS && !finished(); over++) {
      for (let ball = 1, legal = 0; legal < 6 && !finished(); ball++) {
        const d: Delivery = { innings, over, ball, batter: batting[striker], bowler: bowlers[over - 1], ...pick(next()) };
        match.push(d);
        runs += runsOf(d);
        if (isLegal(d)) legal++;
        if (d.wicket) {
          wickets++;
          striker = nextBatter++;
        }
        // Batters cross on odd runs. The one-run penalty for a wide or no-ball is not a crossing.
        const ran = d.runsBat + (isLegal(d) ? d.extras : 0);
        if (ran % 2 === 1) [striker, other] = [other, striker];
      }
      [striker, other] = [other, striker];
    }
    target = runs + 1;
  }
  return match;
}

export const scripts = Array.from({ length: SCRIPTS }, (_, i) => playMatch(i + 1));
export const scriptIndex = (loop: number) => (loop - 1) % SCRIPTS;
export const scriptFor = (loop: number) => scripts[scriptIndex(loop)];

function inningsCard(balls: Delivery[], innings: number) {
  const batters = new Map<string, { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean }>();
  const bowlers = new Map<string, { name: string; legal: number; runs: number; wickets: number }>();
  let [runs, wickets, legal, extras] = [0, 0, 0, 0];

  for (const d of balls) {
    const bat = batters.get(d.batter) ?? { name: d.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
    batters.set(d.batter, bat);
    const bowl = bowlers.get(d.bowler) ?? { name: d.bowler, legal: 0, runs: 0, wickets: 0 };
    bowlers.set(d.bowler, bowl);

    runs += runsOf(d);
    extras += d.extras;
    bat.runs += d.runsBat;
    if (d.runsBat === 4) bat.fours++;
    if (d.runsBat === 6) bat.sixes++;
    if (d.extraType !== "wide") bat.balls++; // a wide is not a ball faced
    if (isLegal(d)) {
      legal++;
      bowl.legal++;
    }
    // Byes and leg byes are not the bowler's fault, so they are not charged to the bowler.
    if (d.extraType !== "bye" && d.extraType !== "legbye") bowl.runs += runsOf(d);
    if (d.wicket) {
      wickets++;
      bowl.wickets++;
      bat.out = true;
    }
  }

  const overs = (n: number) => `${Math.floor(n / 6)}.${n % 6}`;
  return {
    innings,
    battingTeam: TEAMS[innings - 1].name,
    runs,
    wickets,
    legalBalls: legal,
    overs: overs(legal),
    runRate: legal ? Number(((runs * 6) / legal).toFixed(2)) : 0,
    extras,
    batters: [...batters.values()],
    bowlers: [...bowlers.values()].map(({ legal: n, ...b }) => ({ ...b, overs: overs(n) })),
  };
}

// The scoreboard is always worked out from the balls, never stored, so the two cannot disagree.
export function scorecard(balls: Ball[]) {
  const last = balls.at(-1);
  const innings = [1, 2]
    .map((n) => ({ n, balls: balls.filter((b) => b.innings === n) }))
    .filter((i) => i.balls.length)
    .map((i) => inningsCard(i.balls, i.n));
  const [first, second] = innings;
  const target = second ? first.runs + 1 : null;

  let result: string | null = null;
  if (second && second.runs >= target!) {
    const left = 10 - second.wickets;
    result = `${second.battingTeam} won by ${left} wicket${left === 1 ? "" : "s"}`;
  } else if (second && (second.wickets === 10 || second.legalBalls === OVERS * 6)) {
    const margin = first.runs - second.runs;
    result = margin === 0 ? "Match tied" : `${first.battingTeam} won by ${margin} run${margin === 1 ? "" : "s"}`;
  }
  return { loop: last?.loop ?? 1, lastSeq: last?.seq ?? 0, currentInnings: last?.innings ?? 1, currentOver: last?.over ?? 1, target, result, innings };
}

// Overs are numbered 1 to 10 across the whole match, so "has it started?" is a simple comparison.
export const overPosition = (innings: number, over: number) => (innings - 1) * OVERS + over;

// `closed`: predictions are locked up to and including this over position.
// `overDone`: false while the over at `closed` is still being bowled.
export function progress(balls: Ball[]) {
  const last = balls.at(-1);
  if (!last) return { loop: 1, closed: 0, overDone: true };
  const card = scorecard(balls);
  const innings = card.innings.at(-1)!;
  const inningsDone = card.result !== null || innings.wickets === 10 || innings.legalBalls === OVERS * 6;
  const legal = balls.filter((b) => b.innings === last.innings && b.over === last.over && isLegal(b)).length;
  return {
    loop: last.loop,
    closed: inningsDone ? last.innings * OVERS : overPosition(last.innings, last.over),
    overDone: inningsDone || legal === 6,
  };
}

// The over that comes next: the one fans are asked to predict.
export function nextOver(balls: Ball[]) {
  const { loop, closed } = progress(balls);
  if (closed >= OVERS * 2) return { loop: loop + 1, innings: 1, over: 1 };
  return { loop, innings: Math.floor(closed / OVERS) + 1, over: (closed % OVERS) + 1 };
}
