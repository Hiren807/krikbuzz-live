import type { Ball, Score } from "./api";
import { count, mark, OVERS } from "./cricket";

// Numbers hang on the board as painted plates. A plate drops in only when its digit changes.
function Plates({ value }: { value: number }) {
  return (
    <span className="plates" aria-hidden="true">
      {[...String(value)].map((digit, i) => (
        <span className="plate" key={`${i}-${digit}`}>{digit}</span>
      ))}
    </span>
  );
}

function situation(score: Score) {
  const now = score.innings.at(-1)!;
  if (score.result) return score.result;
  if (score.target === null) return `First innings. ${OVERS} overs a side.`;
  const balls = OVERS * 6 - now.legalBalls;
  return `Need ${count(score.target - now.runs, "run")} from ${count(balls, "ball")}`;
}

export function Board({ score, balls }: { score: Score | null; balls: Ball[] }) {
  const now = score?.innings.at(-1);
  if (!score || !now) {
    return <section className="board board-empty" aria-busy="true"><p>Setting up the scoreboard</p></section>;
  }
  const last = balls.at(-1);
  const over = balls.filter((b) => b.innings === last?.innings && b.over === last?.over);
  const crease = now.batters.filter((b) => !b.out);
  const bowler = now.bowlers.at(-1);
  const first = score.innings.length > 1 ? score.innings[0] : null;

  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-main">
        <h1>{now.battingTeam}</h1>
        <p className="visually-hidden">{`${now.runs} for ${now.wickets} in ${now.overs} overs`}</p>
        <div className="figures">
          <Plates value={now.runs} />
          <span className="slash" aria-hidden="true">/</span>
          <Plates value={now.wickets} />
          <dl className="side-figures">
            <div><dt>Overs</dt><dd>{now.overs}</dd></div>
            <div><dt>Run rate</dt><dd>{now.runRate.toFixed(2)}</dd></div>
            {score.target !== null && <div><dt>Target</dt><dd>{score.target}</dd></div>}
          </dl>
        </div>
        <p className={score.result ? "situation won" : "situation"}>{situation(score)}</p>
        {first && <p className="previous">{first.battingTeam} made {first.runs}/{first.wickets} in {first.overs} overs</p>}
      </div>
      <div className="board-crease">
        <table>
          <caption className="visually-hidden">At the crease</caption>
          <tbody>
            {crease.map((b) => (
              <tr key={b.name}>
                <th scope="row">{b.name}{b.name === last?.batter && <span className="on-strike" title="Faced the last ball"><span className="visually-hidden"> faced the last ball</span></span>}</th>
                <td><b>{b.runs}</b> ({b.balls})</td>
              </tr>
            ))}
            {bowler && (
              <tr className="bowler">
                <th scope="row">{bowler.name}</th>
                <td><b>{bowler.wickets}/{bowler.runs}</b> ({bowler.overs})</td>
              </tr>
            )}
          </tbody>
        </table>
        {over.length > 0 && (
          <div className="this-over">
            <h2>This over</h2>
            <ol>
              {over.map((b) => {
                const m = mark(b);
                return <li key={b.seq} className={`disc ${m.kind}`}><span aria-hidden="true">{m.text}</span><span className="visually-hidden">{m.label}</span></li>;
              })}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}
