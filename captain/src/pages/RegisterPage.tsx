import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Eye, EyeOff, Loader2, PartyPopper } from "lucide-react";
import { api, errorText } from "../services/api";
import { useCaptain } from "../context/CaptainContext";
import { Brand, DocumentUpload, Field } from "../components/Common";
import { navigate } from "../App";
import type { Captain, VehicleType } from "../types";
import coast from "../assets/culture/coast-hero.webp";
import yakshagana from "../assets/culture/yakshagana.webp";
import guttu from "../assets/culture/guttu-mane.webp";
import bikePhoto from "../assets/vehicles/tulnad-bike.jpg";
import autoPhoto from "../assets/vehicles/tulnad-auto.jpg";
import carPhoto from "../assets/vehicles/tulnad-car.jpg";

const VEHICLES: { type: VehicleType; photo: string; note: string }[] = [
  { type: "Tulnad Bike", photo: bikePhoto, note: "Two-wheeler · 1 passenger" },
  { type: "Tulnad Auto", photo: autoPhoto, note: "Auto rickshaw · up to 3" },
  { type: "Tulnad Car", photo: carPhoto, note: "Car / cab · up to 4" },
];
const STEPS = ["Personal details", "Vehicle", "Verification", "Review & submit"];

export function AuthVisual({ title, text }: { title: ReactNode; text: string }) {
  return (
    <section className="auth-visual" style={{ backgroundImage: `linear-gradient(160deg, rgba(7,59,58,.55), rgba(9,47,48,.92)), url(${coast})` }}>
      <Brand />
      <div className="auth-visual-copy">
        <span className="eyebrow light">OUR COAST · OUR JOURNEY</span>
        <h2>{title}</h2>
        <p>{text}</p>
        <div className="auth-culture">
          <img src={yakshagana} alt="Yakshagana performer" />
          <img src={guttu} alt="Traditional Guttu Mane" title="Guttu Mane photo: Vaishnu Pilar, CC BY-SA 4.0" />
        </div>
      </div>
      <small className="auth-visual-foot">Mangaluru · Udupi · Manipal · Surathkal · Kasaragod</small>
    </section>
  );
}

export function RegisterPage() {
  const { captain, setCaptain, meta } = useCaptain();
  const firstIncomplete = (c: Captain | null) => (!c ? 0 : !c.vehicle || !c.documents.find((d) => d.type === "PROFILE_PHOTO" && d.url) || !c.documents.find((d) => d.type === "VEHICLE_PHOTO" && d.url) ? 1 : !c.licenceNumber || c.missing.length ? 2 : 3);
  const [step, setStep] = useState(() => firstIncomplete(captain));
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => { if (captain && step === 0) setStep(firstIncomplete(captain)); }, [captain]); // eslint-disable-line react-hooks/exhaustive-deps

  if (submitted || (captain && captain.status !== "DRAFT" && captain.status !== "REJECTED")) {
    return (
      <div className="auth">
        <AuthVisual title={<>Welcome to<br />the crew!</>} text="Our verification team reviews applications quickly. We'll notify you here as soon as you're approved." />
        <section className="auth-panel">
          <div className="welcome">
            <span className="welcome-icon"><PartyPopper size={30} /></span>
            <h1>Welcome to TULNAD Captain! Your application is submitted for verification.</h1>
            <p>We'll check your licence, vehicle and identity documents. You'll get a notification when your account is approved, then you can go online and start earning.</p>
            <button className="cbtn cbtn-primary" onClick={() => { setSubmitted(false); navigate("/status"); }}>View application status <ArrowRight size={16} /></button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="auth reg">
      <AuthVisual title={<>Drive with<br />TULNAD.</>} text="Join Tulunad's own ride platform as a Bike, Auto or Car captain. Fair commission, weekly incentives, local support." />
      <section className="auth-panel wide">
        <div className="auth-brand"><Brand inverse={false} />{!captain && <a className="link" href="#/login">Already registered? Log in</a>}</div>
        <ol className="wizard">
          {STEPS.map((s, i) => <li key={s} className={i < step ? "done" : i === step ? "current" : ""}><span>{i < step ? <Check size={12} /> : i + 1}</span>{s}</li>)}
        </ol>
        {captain?.status === "REJECTED" && <p className="cerror">Your application needs changes: {captain.statusReason}. Update the details below and resubmit.</p>}
        {step === 0 && <PersonalStep onDone={(c) => { setCaptain(c); setStep(1); }} />}
        {step === 1 && captain && meta && <VehicleStep captain={captain} onChange={setCaptain} onBack={null} onNext={() => setStep(2)} />}
        {step === 2 && captain && meta && <VerificationStep captain={captain} onChange={setCaptain} onBack={() => setStep(1)} onNext={() => setStep(3)} />}
        {step === 3 && captain && <ReviewStep captain={captain} onBack={() => setStep(2)} onSubmitted={(c) => { setCaptain(c); setSubmitted(true); }} />}
      </section>
    </div>
  );
}

function PersonalStep({ onDone }: { onDone: (c: Captain) => void }) {
  const { meta } = useCaptain();
  const [f, setF] = useState({ name: "", mobile: "", otp: "", email: "", password: "", confirm: "", address: "", city: "Mangaluru", language: "Tulu" });
  const [sent, setSent] = useState(false);
  const [demo, setDemo] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f, v: string) => { setF((x) => ({ ...x, [k]: v })); setError(""); };

  const sendOtp = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.requestOtp(f.mobile, "register");
      setSent(true);
      setDemo(r.demoCode || "");
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sent) return setError("Verify your mobile number first: tap Send OTP.");
    if (f.password !== f.confirm) return setError("Passwords don't match.");
    setBusy(true);
    try {
      const { confirm: _c, ...body } = f;
      onDone(await api.register(body));
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <form className="step" onSubmit={submit}>
      <h1>Tell us about yourself</h1>
      <p className="step-sub">Use the name exactly as it appears on your driving licence.</p>
      <div className="grid2">
        <Field label="Full name"><input required maxLength={60} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Ravi Poojary" /></Field>
        <Field label="Email address"><input required type="email" value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="you@example.com" /></Field>
      </div>
      <Field label="Mobile number" hint={sent ? "Code sent. Enter it below." : "We'll send a one-time code to verify this number."}>
        <div className="inline">
          <span className="cc">+91</span>
          <input required inputMode="numeric" maxLength={10} value={f.mobile} disabled={sent} onChange={(e) => set("mobile", e.target.value.replace(/\D/g, ""))} placeholder="10-digit mobile" />
          <button type="button" className="cbtn cbtn-soft" onClick={sent ? () => { setSent(false); set("otp", ""); } : sendOtp} disabled={busy || f.mobile.length !== 10}>{sent ? "Change" : "Send OTP"}</button>
        </div>
      </Field>
      {sent && (
        <Field label="Mobile OTP">
          <input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={f.otp} onChange={(e) => set("otp", e.target.value.replace(/\D/g, ""))} placeholder="6-digit code" />
          {demo && <small className="demo">SMS isn't connected yet. Your code is <b>{demo}</b>.</small>}
        </Field>
      )}
      <div className="grid2">
        <Field label="Password"><div className="inline"><input required type={show ? "text" : "password"} minLength={8} value={f.password} onChange={(e) => set("password", e.target.value)} placeholder="8+ characters" /><button type="button" className="eye" onClick={() => setShow(!show)} aria-label="Show password">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></Field>
        <Field label="Confirm password"><input required type={show ? "text" : "password"} value={f.confirm} onChange={(e) => set("confirm", e.target.value)} /></Field>
      </div>
      <Field label="Residential address"><textarea required rows={2} maxLength={300} value={f.address} onChange={(e) => set("address", e.target.value)} placeholder="House, street, area" /></Field>
      <div className="grid2">
        <Field label="City"><select value={f.city} onChange={(e) => set("city", e.target.value)}>{(meta?.cities || ["Mangaluru"]).map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Preferred language"><select value={f.language} onChange={(e) => set("language", e.target.value)}>{(meta?.languages || ["Tulu"]).map((l) => <option key={l}>{l}</option>)}</select></Field>
      </div>
      {error && <p className="cerror" role="alert">{error}</p>}
      <div className="step-actions">
        <span />
        <button className="cbtn cbtn-primary" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : null} Create account & continue <ArrowRight size={16} /></button>
      </div>
    </form>
  );
}

function VehicleStep({ captain, onChange, onNext }: { captain: Captain; onChange: (c: Captain) => void; onBack: null; onNext: () => void }) {
  const { meta } = useCaptain();
  const vehicles = (meta?.vehicleCategories || VEHICLES.map((x) => ({ key: x.type, label: x.type, description: x.note, capacity: 0, requiresPermit: false }))).map((c) => {
    const known = VEHICLES.find((x) => x.type === c.key);
    const photo = known?.photo || (c.key.includes("Bike") ? bikePhoto : c.key.includes("Auto") ? autoPhoto : carPhoto);
    return { type: c.key as VehicleType, photo, note: known?.note || `${c.description || c.label}${c.capacity ? ` · up to ${c.capacity}` : ""}` };
  });
  const [v, setV] = useState({ category: captain.vehicle?.category || vehicles[0]?.type || "Tulnad Bike", regNumber: captain.vehicle?.regNumber || "", model: captain.vehicle?.model || "", colour: captain.vehicle?.colour || "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const photos = captain.documents.filter((d) => d.type === "PROFILE_PHOTO" || d.type === "VEHICLE_PHOTO");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const c = await api.saveVehicle(v);
      onChange(c);
      const missingPhotos = c.documents.filter((d) => (d.type === "PROFILE_PHOTO" || d.type === "VEHICLE_PHOTO") && !d.url);
      if (missingPhotos.length) setError(`Please upload your ${missingPhotos.map((d) => d.label.toLowerCase()).join(" and ")}.`);
      else onNext();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <form className="step" onSubmit={save}>
      <h1>Your vehicle</h1>
      <p className="step-sub">Choose the category you'll drive. You'll only receive requests for this category.</p>
      <div className="vehicle-pick" role="radiogroup" aria-label="Vehicle category">
        {vehicles.map((x) => (
          <button type="button" role="radio" aria-checked={v.category === x.type} key={x.type} className={v.category === x.type ? "active" : ""} onClick={() => setV({ ...v, category: x.type })}>
            <img src={x.photo} alt={x.type} />
            <b>{x.type}</b><small>{x.note}</small>
            {v.category === x.type && <span className="tick"><Check size={13} /></span>}
          </button>
        ))}
      </div>
      <div className="grid3">
        <Field label="Registration number" hint="e.g. KA19AB1234"><input required maxLength={15} value={v.regNumber} onChange={(e) => setV({ ...v, regNumber: e.target.value.toUpperCase() })} /></Field>
        <Field label="Model"><input required maxLength={60} value={v.model} onChange={(e) => setV({ ...v, model: e.target.value })} placeholder="e.g. Honda Activa 6G" /></Field>
        <Field label="Colour"><input required maxLength={30} value={v.colour} onChange={(e) => setV({ ...v, colour: e.target.value })} placeholder="e.g. Pearl White" /></Field>
      </div>
      <div className="docs two">{photos.map((d) => <DocumentUpload key={d.type} doc={d} onUploaded={onChange} />)}</div>
      {error && <p className="cerror" role="alert">{error}</p>}
      <div className="step-actions">
        <span />
        <button className="cbtn cbtn-primary" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : null} Save & continue <ArrowRight size={16} /></button>
      </div>
    </form>
  );
}

function VerificationStep({ captain, onChange, onBack, onNext }: { captain: Captain; onChange: (c: Captain) => void; onBack: () => void; onNext: () => void }) {
  const { meta } = useCaptain();
  const [f, setF] = useState({ licenceNumber: captain.licenceNumber || "", idType: captain.idType || "Aadhaar", idNumber: "", panNumber: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const docs = useMemo(() => captain.documents.filter((d) => d.type !== "PROFILE_PHOTO" && d.type !== "VEHICLE_PHOTO" && (d.required || d.type === "PAN" || d.type === "PERMIT" || d.type === "FITNESS")), [captain.documents]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const c = captain.licenceNumber && !f.idNumber ? captain : await api.saveVerification(f);
      onChange(c);
      const missing = c.documents.filter((d) => d.required && d.status === "MISSING" && d.type !== "PROFILE_PHOTO" && d.type !== "VEHICLE_PHOTO");
      if (missing.length) setError(`Please upload: ${missing.map((d) => d.label).join(", ")}.`);
      else onNext();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <form className="step" onSubmit={save}>
      <h1>Identity & documents</h1>
      <p className="step-sub">Upload clear photos or PDFs. For your privacy we keep only the last 4 digits of your Aadhaar / ID and PAN numbers.</p>
      <div className="grid2">
        <Field label="Driving licence number" hint="e.g. KA1920190012345"><input required={!captain.licenceNumber} maxLength={20} value={f.licenceNumber} onChange={(e) => setF({ ...f, licenceNumber: e.target.value.toUpperCase() })} /></Field>
        <Field label="Identity document"><select value={f.idType} onChange={(e) => setF({ ...f, idType: e.target.value })}>{(meta?.idTypes || ["Aadhaar"]).map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label={`${f.idType} number`} hint={captain.idLast4 ? `Saved: ••••${captain.idLast4}. Leave empty to keep it.` : undefined}><input required={!captain.idLast4} inputMode={f.idType === "Aadhaar" ? "numeric" : "text"} maxLength={14} value={f.idNumber} onChange={(e) => setF({ ...f, idNumber: e.target.value })} autoComplete="off" /></Field>
        <Field label="PAN (if applicable)" hint={captain.panLast4 ? `Saved: ••••${captain.panLast4}` : "Optional"}><input maxLength={10} value={f.panNumber} onChange={(e) => setF({ ...f, panNumber: e.target.value.toUpperCase() })} autoComplete="off" /></Field>
      </div>
      <div className="docs">{docs.map((d) => <DocumentUpload key={d.type} doc={d} onUploaded={onChange} />)}</div>
      {error && <p className="cerror" role="alert">{error}</p>}
      <div className="step-actions">
        <button type="button" className="cbtn cbtn-ghost" onClick={onBack}><ArrowLeft size={16} /> Back</button>
        <button className="cbtn cbtn-primary" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : null} Save & review <ArrowRight size={16} /></button>
      </div>
    </form>
  );
}

function ReviewStep({ captain, onBack, onSubmitted }: { captain: Captain; onBack: () => void; onSubmitted: (c: Captain) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [agree, setAgree] = useState(false);
  const required = captain.documents.filter((d) => d.required);
  return (
    <div className="step">
      <h1>Review your application</h1>
      <div className="review">
        <div><small>Name</small><b>{captain.name}</b></div>
        <div><small>Mobile</small><b>{captain.mobile} {captain.mobileVerified && <CheckCircle2 size={13} className="ok" />}</b></div>
        <div><small>City · Language</small><b>{captain.city} · {captain.language}</b></div>
        <div><small>Vehicle</small><b>{captain.vehicle ? `${captain.vehicle.category} · ${captain.vehicle.regNumber}` : "—"}</b></div>
        <div><small>Model</small><b>{captain.vehicle ? `${captain.vehicle.colour} ${captain.vehicle.model}` : "—"}</b></div>
        <div><small>Licence</small><b>{captain.licenceNumber || "—"}</b></div>
      </div>
      <ul className="checklist">
        {required.map((d) => <li key={d.type} className={d.status === "MISSING" ? "missing" : "ok"}>{d.status === "MISSING" ? "○" : <Check size={13} />} {d.label}</li>)}
      </ul>
      <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I confirm these details are true and I agree to TULNAD's captain terms and code of conduct.</label>
      {error && <p className="cerror" role="alert">{error}</p>}
      <div className="step-actions">
        <button type="button" className="cbtn cbtn-ghost" onClick={onBack}><ArrowLeft size={16} /> Back</button>
        <button className="cbtn cbtn-accept" disabled={busy || !agree} onClick={async () => {
          setBusy(true);
          setError("");
          try { onSubmitted(await api.submitApplication()); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
        }}>{busy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={17} />} Submit application</button>
      </div>
    </div>
  );
}
