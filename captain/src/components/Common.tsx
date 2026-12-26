import { useRef, useState } from "react";
import { CheckCircle2, Clock3, FileText, Loader2, RefreshCw, Upload, XCircle } from "lucide-react";
import { api, errorText, validateUpload, withType } from "../services/api";
import type { Captain, CaptainDocument } from "../types";

export function Brand({ inverse = true }: { inverse?: boolean }) {
  return (
    <a className={`brand ${inverse ? "inverse" : ""}`} href="#/dashboard" aria-label="TULNAD Captain home">
      <svg className="brand-mark" viewBox="0 0 56 30" fill="none" aria-hidden="true">
        <path d="M4 26C9 13 19 6 31 6c10 0 17.5 5 21 12" stroke="#079B79" strokeWidth="6.5" strokeLinecap="round" />
        <path d="M17 26c3.4-6 8.4-9 14.2-9 4.4 0 8.2 1.7 11 4.6" stroke="#F4B942" strokeWidth="3.4" strokeLinecap="round" />
      </svg>
      <span className="brand-text">
        <b>TULNAD<sup>®</sup></b>
        <small>CAPTAIN</small>
      </span>
    </a>
  );
}

const STATUS_BADGE: Record<string, { label: string; icon: typeof CheckCircle2; tone: string }> = {
  MISSING: { label: "Not uploaded", icon: Upload, tone: "muted" },
  PENDING: { label: "Under review", icon: Clock3, tone: "gold" },
  APPROVED: { label: "Verified", icon: CheckCircle2, tone: "green" },
  REJECTED: { label: "Needs re-upload", icon: XCircle, tone: "red" },
};

export function DocStatus({ status }: { status: CaptainDocument["status"] }) {
  const s = STATUS_BADGE[status];
  const Icon = s.icon;
  return <span className={`doc-status ${s.tone}`}><Icon size={12} /> {s.label}</span>;
}

/** Upload / preview / replace one captain document. */
export function DocumentUpload({ doc, onUploaded, disabled = false }: { doc: CaptainDocument; onUploaded: (c: Captain) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const isPdf = doc.mime === "application/pdf";
  const preview = localPreview || (doc.url && !isPdf ? doc.url : null);

  const pick = async (file?: File) => {
    if (!file) return;
    const problem = validateUpload(file, doc.imageOnly);
    if (problem) return setError(problem);
    setError("");
    setBusy(true);
    const url = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
    try {
      const captain = await api.uploadDocument(doc.type, withType(file));
      setLocalPreview(url);
      onUploaded(captain);
    } catch (e) {
      setError(errorText(e));
      if (url) URL.revokeObjectURL(url);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`doc ${doc.status.toLowerCase()}`}>
      <button type="button" className="doc-thumb" onClick={() => input.current?.click()} disabled={disabled || busy} aria-label={`${doc.url ? "Replace" : "Upload"} ${doc.label}`}>
        {busy ? <Loader2 className="spin" size={22} /> : preview ? <img src={preview} alt={doc.label} /> : doc.url && isPdf ? <FileText size={26} /> : <Upload size={22} />}
      </button>
      <div className="doc-body">
        <b>{doc.label}{doc.required && <em> *</em>}</b>
        <DocStatus status={doc.status} />
        {doc.note && <small className="doc-note">{doc.note}</small>}
        {error && <small className="cerror">{error}</small>}
        <div className="doc-actions">
          {doc.url && <a href={doc.url} target="_blank" rel="noreferrer">View</a>}
          {!disabled && <button type="button" onClick={() => input.current?.click()} disabled={busy}>{doc.url ? <><RefreshCw size={12} /> Replace</> : <><Upload size={12} /> Upload</>}</button>}
        </div>
        <small className="doc-hint">{doc.imageOnly ? "JPG, PNG or WebP · up to 8 MB" : "Photo or PDF · up to 10 MB"}</small>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        accept={doc.imageOnly ? "image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp,application/pdf"}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; pick(f); }}
      />
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export const statusLabel: Record<string, string> = {
  DRAFT: "Application in progress",
  PENDING_VERIFICATION: "Pending verification",
  APPROVED: "Approved",
  ACTIVE: "Active",
  REJECTED: "Rejected",
  SUSPENDED: "Suspended",
};
