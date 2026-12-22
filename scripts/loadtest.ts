// Usage: npm run loadtest -- <site address> [fans] [seconds]
import WebSocket from "ws";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const fans = Number(process.argv[3] ?? 50);
const seconds = Number(process.argv[4] ?? 30);
const wsUrl = (query = "") => `${base.replace(/^http/, "ws")}/ws?matchId=demo${query}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function join(query = "") {
  const got = new Map<number, number>(); // seq -> arrival time
  const order: number[] = [];
  const ws = new WebSocket(wsUrl(query));
  ws.on("message", (data) => {
    const message = JSON.parse(String(data));
    if (message.type !== "ball") return;
    got.set(message.seq, performance.now());
    order.push(message.seq);
  });
  const opened = new Promise<void>((resolve, reject) => ws.once("open", resolve).once("error", reject));
  return { ws, got, order, opened };
}

const clients = Array.from({ length: fans }, () => join());
await Promise.all(clients.map((c) => c.opened));
console.log(`${fans} fans connected. Watching for ${seconds} seconds...`);
await sleep(1000); // let every connection settle before counting
const start = performance.now();
await sleep(seconds * 1000);
const stop = performance.now() - 1500; // ignore a ball that may still be on its way

const seqs = [...new Set(clients.flatMap((c) => [...c.got.keys()]))]
  .filter((seq) => {
    const first = Math.min(...clients.map((c) => c.got.get(seq) ?? Infinity));
    return first > start && first < stop;
  })
  .sort((a, b) => a - b);
let missed = 0;
let slowest = 0;
for (const seq of seqs) {
  const times = clients.map((c) => c.got.get(seq));
  missed += times.filter((t) => t === undefined).length;
  const arrived = times.filter((t) => t !== undefined);
  slowest = Math.max(slowest, Math.max(...arrived) - Math.min(...arrived));
}
console.log(`Balls: ${seqs.length}. Missed deliveries: ${missed}. Gap between first and last fan: ${slowest.toFixed(0)} ms at worst.`);

// Drop one fan, let balls go by, then come back asking only for what was missed.
const lastSeen = clients[0].order.at(-1)!;
clients[0].ws.close();
await sleep(8000);
const back = join(`&since=${lastSeen}`);
await back.opened;
await sleep(4000);
const inOrder = back.order.length > 3 && back.order.every((seq, i) => seq === lastSeen + 1 + i);
console.log(`Reconnect after ball ${lastSeen}: got ${back.order[0]} to ${back.order.at(-1)}, ${inOrder ? "in order, none missing" : "WRONG"}.`);

const pass = seqs.length > 0 && missed === 0 && slowest < 1000 && inOrder;
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
