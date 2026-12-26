import { useState, type ReactNode } from "react";
import { ArrowRight, KeyRound, Loader2, LockKeyhole, Mail, ShieldCheck, TimerReset, UserRound } from "lucide-react";
import { errorText, post } from "../services/api";
import { useAuth } from "../context/AuthContext";
import coast from "../assets/coast.webp";
import yakshagana from "../assets/yakshagana.webp";

function Shell({ children, title, sub }: { children: ReactNode; title: string; sub: string }) {
  return (
    <div className="auth">
      <section className="auth-art" style={{ backgroundImage: `linear-gradient(160deg, rgba(9,47,48,.55), rgba(7,59,58,.94)), url(${coast})` }}>
        <div className="auth-brand"><svg viewBox="0 0 56 30" aria-hidden="true"><path d="M4 26C9 13 19 6 31 6c10 0 17.5 5 21 12" stroke="#32C6A6" strokeWidth="6.5" fill="none" strokeLinecap="round" /><path d="M17 26c3.4-6 8.4-9 14.2-9 4.4 0 8.2 1.7 11 4.6" stroke="#F4B942" strokeWidth="3.4" fill="none" strokeLinecap="round" /></svg><b>TULNAD</b><small>MANAGEMENT</small></div>
        <div className="auth-copy">
          <span className="kn">ನಮ್ಮ ಕರಾವಳಿ, ನಮ್ಮ ಪ್ರಯಾಣ</span>
          <h2>Run Tulunad's ride platform with confidence.</h2>
          <p>Live operations, captains, customers, pricing, finance and support, in one console.</p>
          <img src={yakshagana} alt="Yakshagana performer" />
        </div>
        <small className="auth-foot">Authorised Tulnad staff only. Activity is logged.</small>
      </section>
      <section className="auth-panel">
        <div className="auth-box">
          <h1>{title}</h1>
          <p className="muted">{sub}</p>
          {children}
        </div>
      </section>
    </div>
  );
}

export function LoginPage() {
  const { refresh, expired, clearExpired } = useAuth();
  const [mode, setMode] = useState<"login" | "forgot" | "reset">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "login") {
        await post("/auth/login", { email, password });
        clearExpired();
        await refresh();
      } else if (mode === "forgot") {
        const r = await post<{ delivery: string }>("/auth/forgot", { email });
        setMode("reset");
        setInfo(r.delivery === "email" ? "If that account exists, a reset code is on its way by email." : "If that account exists, a reset code was issued. Email isn't configured yet, so ask your system operator for the code from the server log, or ask a Super Admin to reset your password.");
      } else {
        await post("/auth/reset", { token, password });
        setMode("login");
        setPassword("");
        setInfo("Password updated. Sign in with your new password.");
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title={mode === "login" ? "Sign in" : mode === "forgot" ? "Forgot password" : "Reset password"} sub={mode === "login" ? "Use your Tulnad staff account." : mode === "forgot" ? "Enter your staff email to get a reset code." : "Enter the reset code and choose a new password."}>
      {expired && mode === "login" && <p className="notice warn"><TimerReset size={15} /> {expired}</p>}
      {info && <p className="notice">{info}</p>}
      <form onSubmit={submit} className="auth-form">
        {mode !== "reset" && <label className="input"><Mail size={16} /><input type="email" required autoComplete="username" placeholder="Staff email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
        {mode === "reset" && <label className="input"><KeyRound size={16} /><input required placeholder="Reset code" value={token} onChange={(e) => setToken(e.target.value.trim())} autoComplete="one-time-code" /></label>}
        {mode !== "forgot" && <label className="input"><LockKeyhole size={16} /><input type="password" required minLength={mode === "reset" ? 8 : 1} autoComplete={mode === "reset" ? "new-password" : "current-password"} placeholder={mode === "reset" ? "New password (8+ characters)" : "Password"} value={password} onChange={(e) => setPassword(e.target.value)} /></label>}
        {error && <p className="notice bad">{error}</p>}
        <button className="btn btn-primary full" disabled={busy}>{busy && <Loader2 size={16} className="spin" />}{mode === "login" ? "Sign in" : mode === "forgot" ? "Send reset code" : "Set new password"} <ArrowRight size={16} /></button>
      </form>
      {mode === "login" ? <button className="link" onClick={() => { setMode("forgot"); setInfo(""); setError(""); }}>Forgot password?</button> : <button className="link" onClick={() => { setMode("login"); setError(""); }}>Back to sign in</button>}
    </Shell>
  );
}

export function SetupPage() {
  const { refresh } = useAuth();
  const [f, setF] = useState({ setupKey: "", name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Shell title="Set up the Management website" sub="No admin accounts exist yet. Create the first Super Admin using the setup key printed in the server log (or the ADMIN_KEY you configured).">
      <form className="auth-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); try { await post("/setup", f); await refresh(); } catch (err) { setError(errorText(err)); } finally { setBusy(false); } }}>
        <label className="input"><KeyRound size={16} /><input required placeholder="Setup key from the server log" value={f.setupKey} onChange={(e) => setF({ ...f, setupKey: e.target.value.trim() })} autoComplete="off" /></label>
        <label className="input"><UserRound size={16} /><input required placeholder="Your name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="input"><Mail size={16} /><input required type="email" placeholder="Your email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="input"><LockKeyhole size={16} /><input required type="password" minLength={8} placeholder="Password (8+ characters)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" /></label>
        {error && <p className="notice bad">{error}</p>}
        <button className="btn btn-primary full" disabled={busy}>{busy && <Loader2 size={16} className="spin" />}<ShieldCheck size={16} /> Create Super Admin</button>
      </form>
    </Shell>
  );
}

export function ChangePasswordPage({ forced = false }: { forced?: boolean }) {
  const { refresh, logout } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Shell title={forced ? "Choose a new password" : "Change password"} sub={forced ? "You're signed in with a temporary password. Choose your own to continue." : "Update your password."}>
      <form className="auth-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); try { await post("/auth/change-password", { current, password: next }); await refresh(); } catch (err) { setError(errorText(err)); } finally { setBusy(false); } }}>
        <label className="input"><LockKeyhole size={16} /><input required type="password" placeholder="Current (temporary) password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></label>
        <label className="input"><KeyRound size={16} /><input required type="password" minLength={8} placeholder="New password (8+ characters)" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></label>
        {error && <p className="notice bad">{error}</p>}
        <button className="btn btn-primary full" disabled={busy}>{busy && <Loader2 size={16} className="spin" />}Save password</button>
      </form>
      <button className="link" onClick={logout}>Sign out</button>
    </Shell>
  );
}
