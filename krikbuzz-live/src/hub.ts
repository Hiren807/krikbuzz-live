import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { MatchEngine } from "./engine.js";

const MAX_BACKLOG = 1_000_000; // bytes waiting for one slow fan before we disconnect them

export function attachHub(server: Server, engines: Map<string, MatchEngine>, heartbeatMs = 30_000) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const rooms = new Map([...engines.keys()].map((id) => [id, new Set<WebSocket>()]));
  const alive = new WeakSet<WebSocket>();

  for (const [id, engine] of engines) {
    engine.onBall((ball) => {
      // Built once and sent to everyone, so 50 fans cost one JSON.stringify, not 50.
      const messages = [
        JSON.stringify({ type: "ball", matchId: id, ...ball }),
        JSON.stringify({ type: "score", matchId: id, ...engine.score() }),
      ];
      for (const ws of rooms.get(id)!) {
        // A fan this far behind would fill our memory. They reconnect and get a replay.
        if (ws.bufferedAmount > MAX_BACKLOG) ws.terminate();
        else for (const message of messages) ws.send(message);
      }
    });
  }

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const id = url.searchParams.get("matchId") ?? "";
    const since = url.searchParams.get("since");
    const engine = engines.get(id);
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    socket.on("error", () => socket.destroy());
    if (url.pathname !== "/ws" || !engine) return refuse("404 Not Found");
    if (since !== null && !/^\d{1,9}$/.test(since)) return refuse("400 Bad Request");

    wss.handleUpgrade(req, socket, head, (ws) => {
      // There is no `await` between the replay and joining the room, so no ball can arrive in
      // between: none is missed, none is sent twice, and missed balls always come before live ones.
      if (since !== null) {
        for (const ball of engine.since(Number(since))) ws.send(JSON.stringify({ type: "ball", matchId: id, ...ball }));
      }
      ws.send(JSON.stringify({ type: "score", matchId: id, ...engine.score() }));
      rooms.get(id)!.add(ws);

      alive.add(ws);
      ws.on("pong", () => alive.add(ws));
      ws.on("error", () => ws.terminate());
      ws.on("close", () => rooms.get(id)!.delete(ws));
    });
  });

  // Phones that lose signal never say goodbye. No answer to a ping means the fan is gone.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) ws.terminate();
      else {
        alive.delete(ws);
        ws.ping();
      }
    }
  }, heartbeatMs);

  return {
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.close(1001, "Server restarting"); // clients reconnect with `since`
    },
  };
}
