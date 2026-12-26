import { useState } from "react";
import { ArrowRight, Eye, EyeOff, KeyRound, Loader2, LockKeyhole, Mail, Phone } from "lucide-react";
import { api, errorText } from "../services/api";
import { useCaptain } from "../context/CaptainContext";
import { Brand } from "../components/Common";
import { navigate } from "../App";
import { AuthVisual } from "./RegisterPage";

export function LoginPage() {
  const { setCaptain } = useCaptain();
  const [mode, setMode] = useState<"otp" | "password" | "reset">("otp");
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [demoCode, setDemoCode] = useState("");
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const switchMode = (m: typeof mode) => { setMode(m); setSent(false); setCode(""); setDemoCode(""); setError(""); setInfo(""); };
  const done = (c: Awaited<ReturnType<typeof api.login>>) => { setCaptain(c); navigate(c.status === "DRAFT" ? "/register" : "/dashboard"); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "password") done(await api.login(email, password, remember));
      else if (!sent) {
        const r = await api.requestOtp(mobile, mode === "reset" ? "reset" : "login");
        setSent(true);
        setDemoCode(r.demoCode || "");
      } else if (mode === "otp") done(await api.verifyOtp(mobile, code, remember));
      else {
        await api.resetPassword(mobile, code, password);
        switchMode("password");
        setInfo("Password updated. Log in with your new password.");
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <AuthVisual title={<>Namaskara,<br />Captain!</>} text="Log in to go online, receive nearby ride requests and track your earnings." />
      <section className="auth-panel">
        <div className="auth-brand"><Brand inverse={false} /></div>
        <form className="auth-form" onSubmit={submit}>
          <span className="eyebrow">ಕರಾವಳಿಯ ಸವಾರಿ · CAPTAIN LOGIN</span>
          <h1>{mode === "reset" ? "Reset your password" : "Log in to TULNAD Captain"}</h1>
          {mode !== "reset" && (
            <div className="tabs">
              <button type="button" className={mode === "otp" ? "active" : ""} onClick={() => switchMode("otp")}>Mobile OTP</button>
              <button type="button" className={mode === "password" ? "active" : ""} onClick={() => switchMode("password")}>Email & password</button>
            </div>
          )}
          {info && <p className="cinfo">{info}</p>}

          {mode !== "password" && (
            <>
              <label className="input"><Phone size={16} /><span className="cc">+91</span><input inputMode="numeric" maxLength={10} placeholder="Registered mobile number" value={mobile} disabled={sent} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))} required /></label>
              {sent && <label className="input"><KeyRound size={16} /><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required /></label>}
              {sent && mode === "reset" && <label className="input"><LockKeyhole size={16} /><input type={show ? "text" : "password"} minLength={8} placeholder="New password (8+ characters)" value={password} onChange={(e) => setPassword(e.target.value)} required /><button type="button" className="eye" onClick={() => setShow(!show)} aria-label="Show password">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></label>}
              {sent && demoCode && <p className="demo">SMS isn't connected yet. Your code is <b>{demoCode}</b>.</p>}
            </>
          )}
          {mode === "password" && (
            <>
              <label className="input"><Mail size={16} /><input type="email" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
              <label className="input"><LockKeyhole size={16} /><input type={show ? "text" : "password"} placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required /><button type="button" className="eye" onClick={() => setShow(!show)} aria-label="Show password">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></label>
            </>
          )}
          {mode !== "reset" && (
            <div className="auth-row">
              <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember me</label>
              <button type="button" className="link" onClick={() => switchMode("reset")}>Forgot password?</button>
            </div>
          )}
          {error && <p className="cerror" role="alert">{error}</p>}
          <button className="cbtn cbtn-primary full" disabled={busy}>
            {busy ? <Loader2 size={17} className="spin" /> : null}
            {mode === "password" ? "Log in" : !sent ? "Send code" : mode === "reset" ? "Set new password" : "Verify & log in"} <ArrowRight size={16} />
          </button>
          {sent && <button type="button" className="link center" onClick={() => { setSent(false); setCode(""); }}>Change number / resend code</button>}
          {mode === "reset" && <button type="button" className="link center" onClick={() => switchMode("password")}>Back to login</button>}
          <p className="auth-switch">New to TULNAD Captain? <a href="#/register">Register as a captain</a></p>
          <p className="auth-switch small">Looking to book a ride? Use the TULNAD customer website.</p>
        </form>
      </section>
    </div>
  );
}
