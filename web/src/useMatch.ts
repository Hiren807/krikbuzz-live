import { useEffect, useRef, useState } from "react";
import { api, saved, type Ball, type ChatMessage, type Leader, type Score } from "./api";

export type Status = "connecting" | "live" | "slow" | "offline";
const HISTORY = 90; // enough balls to cover the whole current match
const SILENCE_MS = 10_000; // a ball comes every 2.5 seconds, so this much silence means a dead connection

// Keeps the page in step with the server. It remembers the last ball it saw (`seq`) and asks for
// everything after it whenever it reconnects, so no ball is missed.
//
// Some networks block WebSockets. So every attempt first catches up over plain HTTP: if the
// WebSocket then fails, the page still updates every few seconds ("slow") instead of freezing.
export function useMatch() {
  const [status, setStatus] = useState<Status>("connecting");
  const [score, setScore] = useState<Score | null>(() => saved.get<Score>("score"));
  const [balls, setBalls] = useState<Ball[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [leaders, setLeaders] = useState<Leader[]>([]);
  const lastSeq = useRef<number | null>(null);

  useEffect(() => {
    let ws: WebSocket | undefined;
    let retry: number | undefined;
    let silence: number | undefined;
    let failures = 0;
    let closed = false;

    const addChat = (messages: ChatMessage[]) =>
      setChat((old) => [...new Map([...old, ...messages].map((m) => [m.id, m])).values()].sort((a, b) => a.id - b.id).slice(-100));

    const showScore = (latest: Score) => {
      setScore(latest);
      saved.set("score", latest);
    };
    const addBalls = (more: Ball[]) => {
      const fresh = more.filter((b) => b.seq > lastSeq.current!);
      if (!fresh.length) return;
      lastSeq.current = fresh.at(-1)!.seq;
      setBalls((old) => [...old, ...fresh].slice(-HISTORY));
    };
    const catchUpTalk = () => {
      // Chat and the leaderboard have no seq, so fetch them whole.
      api<{ messages: ChatMessage[] }>("/matches/demo/chat").then((r) => addChat(r.messages)).catch(() => {});
      api<{ leaderboard: Leader[] }>("/matches/demo/leaderboard").then((r) => setLeaders(r.leaderboard)).catch(() => {});
    };

    const again = (next: Status) => {
      if (closed) return;
      setStatus(next);
      window.clearTimeout(retry);
      // Wait longer after each failure, plus a random bit so fans do not all return at once.
      retry = window.setTimeout(connect, Math.min(4000, 500 * 2 ** failures++) + Math.random() * 500);
    };

    const heard = () => {
      window.clearTimeout(silence);
      silence = window.setTimeout(() => ws?.close(), SILENCE_MS);
    };

    async function connect() {
      try {
        const match = await api<{ score: Score }>("/matches/demo");
        lastSeq.current ??= Math.max(0, match.score.lastSeq - HISTORY);
        const missed = await api<{ balls: Ball[] }>(`/matches/demo/balls?since=${lastSeq.current}`);
        if (closed) return;
        addBalls(missed.balls);
        showScore(match.score);
      } catch {
        return again("offline");
      }
      if (closed) return;
      const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/ws?matchId=demo&since=${lastSeq.current}`);
      ws = socket;
      heard();
      socket.onopen = () => {
        failures = 0;
        setStatus("live");
        catchUpTalk();
      };
      socket.onmessage = (event) => {
        heard();
        const message = JSON.parse(event.data);
        if (message.type === "ball") addBalls([message]);
        else if (message.type === "score") showScore(message);
        else if (message.type === "leaderboard") setLeaders(message.leaderboard);
        else if (message.type === "chat") addChat([message.message]);
      };
      socket.onclose = () => {
        if (ws !== socket || closed) return;
        catchUpTalk();
        again("slow"); // HTTP worked a moment ago. If it stops working too, the next attempt says so.
      };
    }

    const backOnline = () => {
      failures = 0;
      window.clearTimeout(retry);
      if (ws?.readyState !== WebSocket.OPEN) connect();
    };
    window.addEventListener("online", backOnline);
    connect();
    return () => {
      closed = true;
      window.removeEventListener("online", backOnline);
      window.clearTimeout(retry);
      window.clearTimeout(silence);
      ws?.close();
    };
  }, []);

  const current = balls.filter((b) => b.loop === score?.loop);
  // If we joined part-way through an over, leave that part out rather than show a wrong count.
  const start = current.findIndex((b) => b.ball === 1);
  return { status, score, balls: start < 0 ? [] : current.slice(start), chat, leaders };
}
