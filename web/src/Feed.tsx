import type { Ball, Score } from "./api";
import { count, mark, runs, TEAMS, toOvers } from "./cricket";

export function Feed({ balls }: { balls: Ball[] }) {
  if (!balls.length) return <p className="empty">The next ball will appear here in a moment.</p>;
  return (
    <>
      {toOvers(balls).reverse().map((o) => {
        const total = o.balls.reduce((sum, b) => sum + runs(b), 0);
        return (
          <section className="over" key={`${o.innings}-${o.over}`}>
            <h3><span>Over {o.over}</span> <span className="quiet">{o.bowler} to {TEAMS[o.innings - 1]}</span> <span className="over-total">{count(total, "run")}</span></h3>
            <ol>
              {[...o.balls].reverse().map((b) => {
                const m = mark(b);
                return (
                  <li key={b.seq} className="ball">
                    <span className="ball-name">{b.name}</span>
                    <span className={`disc ${m.kind}`}><span aria-hidden="true">{m.text}</span><span className="visually-hidden">{m.label}</span></span>
                    <p>{b.commentary ?? `${b.bowler} to ${b.batter}, ${m.label}.`}</p>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      {balls.some((b) => b.byAi) && <p className="note">Commentary is written by AI from the ball data.</p>}
    </>
  );
}

export function Scorecard({ score }: { score: Score | null }) {
  if (!score?.innings.length) return <p className="empty">The scorecard fills in once the first ball is bowled.</p>;
  return (
    <>
      {[...score.innings].reverse().map((i) => (
        <section className="innings" key={i.innings}>
          <h3>{i.battingTeam} <span className="over-total">{i.runs}/{i.wickets} ({i.overs})</span></h3>
          <table>
            <thead><tr><th scope="col">Batter</th><th scope="col">Runs</th><th scope="col">Balls</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
            <tbody>
              {i.batters.map((b) => (
                <tr key={b.name}><th scope="row">{b.name} <span className="quiet">{b.out ? "out" : "not out"}</span></th><td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>
              ))}
              <tr><th scope="row">Extras</th><td><b>{i.extras}</b></td><td /><td /><td /></tr>
            </tbody>
          </table>
          <table>
            <thead><tr><th scope="col">Bowler</th><th scope="col">Overs</th><th scope="col">Runs</th><th scope="col">Wickets</th></tr></thead>
            <tbody>
              {i.bowlers.map((b) => <tr key={b.name}><th scope="row">{b.name}</th><td>{b.overs}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td></tr>)}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}
