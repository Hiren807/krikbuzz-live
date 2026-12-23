import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type Session } from "./api";

export function Login({ onDone, onClose }: { onDone: (s: Session) => void; onClose: () => void }) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const isNew = mode === "signup";
  // showModal keeps keyboard focus inside the dialog and closes it on Escape.
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError("");
    try {
      onDone(await api<Session>(`/auth/${mode}`, { body }));
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="login-title">
      <form onSubmit={submit}>
        <h2 id="login-title">{isNew ? "Create your account" : "Log in"}</h2>
        {isNew && <><label htmlFor="name">Name shown to other fans</label><input id="name" name="name" required maxLength={60} autoComplete="nickname" /></>}
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" required autoComplete="email" />
        <label htmlFor="password">Password{isNew && " (8 characters or more)"}</label>
        <input id="password" name="password" type="password" required minLength={isNew ? 8 : 1} autoComplete={isNew ? "new-password" : "current-password"} />
        <p className="feedback error" role="alert">{error}</p>
        <div className="actions">
          <button type="submit" disabled={busy}>{isNew ? "Create account" : "Log in"}</button>
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
        <button type="button" className="link" onClick={() => { setMode(isNew ? "login" : "signup"); setError(""); }}>
          {isNew ? "I already have an account" : "I need an account"}
        </button>
      </form>
    </dialog>
  );
}
