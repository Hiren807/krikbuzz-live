import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api, ApiError, saved, type Session } from "./api";
import { Board } from "./Board";
import { Feed, Scorecard } from "./Feed";
import { Login } from "./Login";
import { Predict } from "./Predict";
import { Ask, Chat } from "./Talk";
import { useMatch } from "./useMatch";

const TABS = { balls: "Balls", predict: "Predict", chat: "Chat", ask: "Ask", card: "Scorecard" };
type Tab = keyof typeof TABS;

function useWide() {
  const query = "(min-width: 960px)";
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => setWide(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return wide;
}

export function App() {
  const match = useMatch();
  const wide = useWide();
  const [picked, setTab] = useState<Tab>("balls");
  const [session, setSession] = useState<Session | null>(() => saved.get<Session>("session"));
  const [loggingIn, setLoggingIn] = useState(false);
  const [notice, setNotice] = useState("");
  const tabRow = useRef<HTMLDivElement>(null);

  // On a wide screen the balls have their own column, so they are not a tab.
  const tabs = (Object.keys(TABS) as Tab[]).filter((t) => !(wide && t === "balls"));
  const tab = tabs.includes(picked) ? picked : "predict";

  const keep = (s: Session | null) => { setSession(s); saved.set("session", s); };
  const explain = (e: unknown) => {
    if (e instanceof ApiError && e.status === 401) {
      keep(null);
      return "Your login has expired. Log in again.";
    }
    return e instanceof Error ? e.message : "Something went wrong. Try again.";
  };

  function moveTab(e: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
    setTab(next);
    tabRow.current?.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  }

  async function bowlOver() {
    setNotice("");
    try {
      await api("/matches/demo/simulate", { token: session!.token, body: { balls: 6 } });
    } catch (e) {
      setNotice(explain(e));
    }
  }

  const last = match.balls.at(-1);
  const people = { session, onLogin: () => setLoggingIn(true), onError: explain };

  return (
    <>
      <a className="skip" href="#main">Skip to the match</a>
      <header>
        <p className="brand">Krikbuzz Live</p>
        <div className="account">
          {session?.user.role === "admin" && <button type="button" className="secondary" onClick={bowlOver}>Bowl 6 balls</button>}
          {session ? (
            <><span className="who">{session.user.name}</span><button type="button" className="secondary" onClick={() => keep(null)}>Log out</button></>
          ) : <button type="button" className="secondary" onClick={() => setLoggingIn(true)}>Log in</button>}
        </div>
      </header>

      <main id="main">
        <p className={`status ${match.status}`} role="status">
          {match.status === "live" ? "Live" : match.status === "slow" ? "Updating every few seconds" : match.status === "connecting" ? "Connecting to the match" : match.score ? "Connection lost. This is the last score we have. Reconnecting" : "We can't reach the match. Trying again"}
        </p>
        {notice && <p className="status offline" role="alert">{notice}</p>}
        <Board score={match.score} balls={match.balls} />
        {/* Read out big moments only. Every ball would be too much. */}
        <p className="visually-hidden" aria-live="polite">
          {match.score?.result ?? (last?.wicket ? `Wicket. ${last.batter} is out.` : last?.runsBat === 6 ? `Six by ${last.batter}.` : "")}
        </p>

        <div className="columns">
          {wide && <section className="column" aria-labelledby="balls-title"><h2 id="balls-title">Ball by ball</h2><Feed balls={match.balls} /></section>}
          <div className="column">
            <div className="tabs" role="tablist" aria-label="Match sections" ref={tabRow} onKeyDown={moveTab}>
              {tabs.map((t) => (
                <button key={t} type="button" role="tab" id={`tab-${t}`} aria-selected={t === tab} aria-controls="panel" tabIndex={t === tab ? 0 : -1} onClick={() => setTab(t)}>{TABS[t]}</button>
              ))}
            </div>
            <div id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
              {tab === "balls" && <Feed balls={match.balls} />}
              {tab === "predict" && <Predict score={match.score} leaders={match.leaders} {...people} />}
              {tab === "chat" && <Chat messages={match.chat} {...people} />}
              {tab === "ask" && <Ask onError={explain} />}
              {tab === "card" && <Scorecard score={match.score} />}
            </div>
          </div>
        </div>
      </main>
      {loggingIn && <Login onClose={() => setLoggingIn(false)} onDone={(s) => { keep(s); setLoggingIn(false); }} />}
    </>
  );
}
