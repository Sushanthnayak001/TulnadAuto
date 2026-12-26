import { CheckCircle2, Clock3, FileWarning, Hourglass, ShieldAlert, ShieldCheck } from "lucide-react";
import { useCaptain } from "../context/CaptainContext";
import { DocStatus, statusLabel } from "../components/Common";
import { navigate } from "../App";

export function StatusPage() {
  const { captain } = useCaptain();
  if (!captain) return null;
  const s = captain.status;
  const icon = s === "PENDING_VERIFICATION" ? <Hourglass size={28} /> : s === "REJECTED" ? <FileWarning size={28} /> : s === "SUSPENDED" ? <ShieldAlert size={28} /> : <ShieldCheck size={28} />;
  return (
    <div className="page narrow">
      <section className={`status-hero st-${s.toLowerCase()}`}>
        <span className="status-icon">{icon}</span>
        <div>
          <small>Account status</small>
          <h1>{statusLabel[s]}</h1>
          <p>
            {s === "PENDING_VERIFICATION" && "Welcome to TULNAD Captain! Your application is submitted for verification. We'll notify you as soon as it's approved."}
            {s === "REJECTED" && <>Your application wasn't approved yet{captain.statusReason ? `: ${captain.statusReason}` : "."} Update your documents and resubmit.</>}
            {s === "SUSPENDED" && <>Your account is suspended{captain.statusReason ? `: ${captain.statusReason}` : "."} Contact support to resolve this.</>}
            {(s === "APPROVED" || s === "ACTIVE") && "You're verified and ready to receive rides."}
          </p>
          {s === "REJECTED" && <button className="cbtn cbtn-primary" onClick={() => navigate("/register")}>Update & resubmit</button>}
          {s === "SUSPENDED" && <button className="cbtn cbtn-primary" onClick={() => navigate("/support")}>Contact support</button>}
        </div>
      </section>
      <section className="card">
        <h2>Verification checklist</h2>
        <ul className="doc-list">
          <li><span><CheckCircle2 size={15} className="ok" /> Mobile number verified</span><em>{captain.mobile}</em></li>
          <li><span>{captain.vehicle ? <CheckCircle2 size={15} className="ok" /> : <Clock3 size={15} />} Vehicle details</span><em>{captain.vehicle ? `${captain.vehicle.category} · ${captain.vehicle.regNumber}` : "Missing"}</em></li>
          {captain.documents.filter((d) => d.required || d.url).map((d) => <li key={d.type}><span>{d.label}</span><DocStatus status={d.status} /></li>)}
        </ul>
        {captain.submittedAt && <p className="muted">Submitted {new Date(captain.submittedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>}
      </section>
    </div>
  );
}
