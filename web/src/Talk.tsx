import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type ChatMessage, type Session } from "./api";

interface ChatProps { messages: ChatMessage[]; session: Session | null; onLogin: () => void; onError: (e: unknown) => string }

export function Chat({ messages, session, onLogin, onError }: ChatProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const atEnd = useRef(true);

  // Follow new messages, unless the fan has scrolled up to read older ones.
  useEffect(() => {
    if (atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!session) return onLogin();
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/matches/demo/chat", { token: session.token, body: { text } });
      setText("");
    } catch (err) {
      setError(onError(err));
    }
    setBusy(false);
  }

  return (
    <div className="talk">
      {messages.length ? (
        <ol className="messages" ref={list} role="log" aria-label="Chat messages" tabIndex={0}
          onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
          {messages.map((m) => <li key={m.id} className={m.bot ? "bot" : undefined}><b>{m.name}</b> {m.text}</li>)}
        </ol>
      ) : <p className="empty">No messages yet. Say something about the last ball.</p>}
      <form onSubmit={send}>
        <label htmlFor="chat-text">Message</label>
        <div className="field">
          <input id="chat-text" value={text} maxLength={280} autoComplete="off" onChange={(e) => setText(e.target.value)} aria-describedby="chat-error" />
          <button type="submit" disabled={busy}>{session ? "Send" : "Log in to chat"}</button>
        </div>
        <p id="chat-error" className="feedback error" role="alert">{error}</p>
      </form>
      <p className="note">Match Bot replies to every message, using only the scorecard.</p>
    </div>
  );
}

const IDEAS = ["Who is the top scorer?", "What is the target?", "Who has the most wickets?", "What happened in over 2?"];
const VOICE_ERRORS: Record<string, string> = {
  "no-speech": "I didn't hear anything. Check your microphone is on, then press Speak and talk straight away.",
  "audio-capture": "No microphone found. Connect one or type your question.",
  "not-allowed": "Allow the microphone in your browser to ask by voice.",
  "service-not-allowed": "This browser doesn't allow voice questions. Type your question instead.",
  network: "The browser's voice service can't be reached. Type your question instead.",
};
const Speech: any = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

const canSpeak = "speechSynthesis" in window;

function say(text: string) {
  if (speechSynthesis.speaking) speechSynthesis.cancel(); // don't queue behind an older answer
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

// iPhones let a page speak later only if it first spoke during a tap. So the tap on Speak also
// plays a silent phrase, and the real answer can then be read out when it arrives.
function allowSpeech() {
  if (!canSpeak) return;
  speechSynthesis.cancel(); // also stops an old answer from being heard as the new question
  const silent = new SpeechSynthesisUtterance(" ");
  silent.volume = 0;
  speechSynthesis.speak(silent);
}

export function Ask({ onError }: { onError: (e: unknown) => string }) {
  const [question, setQuestion] = useState("");
  const [log, setLog] = useState<{ question: string; answer: string; aloud: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const recogniser = useRef<any>(null);
  useEffect(() => () => recogniser.current?.abort(), []);

  async function ask(text: string, aloud = false) {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const { answer } = await api<{ answer: string }>("/matches/demo/ask", { body: { question: text } });
      setLog((old) => [{ question: text, answer, aloud }, ...old].slice(0, 10));
      setQuestion("");
      if (aloud && canSpeak) say(answer);
    } catch (e) {
      setError(onError(e));
    }
    setBusy(false);
  }

  function listen() {
    if (listening) return recogniser.current?.stop();
    const r = new Speech();
    recogniser.current = r;
    r.lang = "en-IN";
    r.onresult = (e: any) => {
      const heard = e.results[0][0].transcript;
      setQuestion(heard);
      ask(heard, true);
    };
    r.onerror = (e: any) => {
      if (e.error === "aborted") return;
      setError(VOICE_ERRORS[e.error] ?? "Voice isn't working in this browser. Type your question instead.");
    };
    r.onend = () => setListening(false);
    setError("");
    allowSpeech();
    setListening(true);
    r.start();
  }

  return (
    <div className="talk">
      <form onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <label htmlFor="question">Ask about this match</label>
        <div className="field">
          <input id="question" value={question} maxLength={300} autoComplete="off" onChange={(e) => setQuestion(e.target.value)} />
          <button type="submit" disabled={busy}>{busy ? "Checking" : "Ask"}</button>
          {Speech && <button type="button" className="secondary" aria-pressed={listening} onClick={listen}>{listening ? "Stop" : "Speak"}</button>}
        </div>
        <p className="feedback" role="status">{listening && "Listening. Ask your question now."}</p>
        <p className="feedback error" role="alert">{error}</p>
      </form>
      <div className="ideas">
        {IDEAS.map((idea) => <button key={idea} type="button" className="secondary" disabled={busy} onClick={() => ask(idea)}>{idea}</button>)}
      </div>
      <dl className="answers" aria-live="polite">
        {log.map((entry, i) => (
          <div key={log.length - i}>
            <dt>{entry.question}</dt>
            <dd>{entry.answer}</dd>
            {canSpeak && <dd><button type="button" className="secondary hear" onClick={() => say(entry.answer)}>{entry.aloud ? "Hear again" : "Hear answer"}</button></dd>}
          </div>
        ))}
      </dl>
      <p className="note">Every number comes from the scorecard, not from the AI.</p>
    </div>
  );
}
