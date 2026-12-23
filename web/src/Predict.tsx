import { useCallback, useEffect, useState } from "react";
import { api, type Leader, type Prediction, type Score, type Session } from "./api";
import { count, TEAMS } from "./cricket";

const BUCKETS = [
  { value: "0-5", label: "0 to 5" },
  { value: "6-10", label: "6 to 10" },
  { value: "11+", label: "11 or more" },
];
const say = (bucket: string) => BUCKETS.find((b) => b.value === bucket)!.label;

interface Props { score: Score | null; leaders: Leader[]; session: Session | null; onLogin: () => void; onError: (e: unknown) => string }

export function Predict({ score, leaders, session, onLogin, onError }: Props) {
  const [mine, setMine] = useState<Prediction[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = score?.nextOver;
  const token = session?.token;

  const refresh = useCallback(async () => {
    if (!token) return setMine([]);
    try {
      setMine((await api<{ predictions: Prediction[] }>("/matches/demo/predictions", { token })).predictions);
    } catch { /* the list simply stays as it was */ }
  }, [token]);
  // The leaderboard changes whenever an over is scored, so my points may have changed too.
  useEffect(() => { refresh(); }, [refresh, leaders]);
  useEffect(() => setError(""), [next?.loop, next?.innings, next?.over]);

  const chosen = next && mine.find((p) => p.loop === next.loop && p.innings === next.innings && p.over === next.over);

  async function pick(bucket: string) {
    if (!session) return onLogin();
    setBusy(true);
    setError("");
    try {
      await api("/matches/demo/predictions", { token, body: { innings: next!.innings, over: next!.over, bucket } });
    } catch (e) {
      setError(onError(e));
    }
    await refresh();
    setBusy(false);
  }

  return (
    <>
      <section className="predict">
        {next ? (
          <>
            <h3>How many runs in {next.loop === score!.loop ? `over ${next.over}` : "the first over of the next match"}?</h3>
            <p className="quiet">{TEAMS[next.innings - 1]} batting. Closes when that over begins.</p>
            <div className="buckets" role="group" aria-label="Runs in the over">
              {BUCKETS.map((b) => (
                <button key={b.value} type="button" aria-pressed={chosen?.bucket === b.value} disabled={busy || !!chosen} onClick={() => pick(b.value)}>{b.label}</button>
              ))}
            </div>
            <p className="feedback" role="status">
              {error || (chosen ? `Locked in: ${say(chosen.bucket)} runs.` : session ? "10 points for the right range, 3 for the one beside it." : "Log in to make a prediction.")}
            </p>
          </>
        ) : <p className="empty">Predictions open when the match loads.</p>}
      </section>
      <section>
        <h3>Leaderboard</h3>
        {leaders.length ? (
          <ol className="leaders">
            {leaders.slice(0, 10).map((l) => (
              <li key={l.userId} className={l.userId === session?.user.id ? "me" : undefined}>
                <span className="rank">{l.rank}</span><span className="who">{l.name}{l.userId === session?.user.id && " (you)"}</span><b>{count(l.points, "point")}</b>
              </li>
            ))}
          </ol>
        ) : <p className="empty">No scores yet. Predict the next over to go top.</p>}
      </section>
      {mine.length > 0 && (
        <section>
          <h3>Your predictions</h3>
          <ul className="mine">
            {mine.slice(0, 6).map((p) => (
              <li key={`${p.loop}-${p.innings}-${p.over}`}><span>{TEAMS[p.innings - 1]}, over {p.over}: {say(p.bucket)}</span><b>{p.points === null ? "Waiting" : count(p.points, "point")}</b></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
