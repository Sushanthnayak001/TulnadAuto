// Upload validation and private file storage.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.mjs";
import { HttpError, readBody } from "./http.mjs";

export const MIME_BY_EXT = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };
const IMAGE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

/** Identifies a file by its leading bytes rather than its name. */
export function sniffFile(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", mime: "image/png" };
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return { ext: "webp", mime: "image/webp" };
  if (buf.length > 5 && buf.toString("ascii", 0, 5) === "%PDF-") return { ext: "pdf", mime: "application/pdf" };
  return null;
}

/**
 * Reads an uploaded file from the raw request body and validates it.
 * allowPdf: identity/vehicle documents may be PDFs; photos must be images.
 */
export async function readUpload(req, { allowPdf = false, maxBytes = config.limits.photoBytes } = {}) {
  const declared = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  const allowed = IMAGE_TYPES.has(declared) || (allowPdf && declared === "application/pdf");
  const kinds = allowPdf ? "JPG, PNG, WebP or PDF" : "JPG, PNG or WebP";
  if (!allowed) throw new HttpError(415, `Files must be ${kinds}.`);
  const mb = Math.round(maxBytes / 1048576);
  const buf = await readBody(req, maxBytes, `File is larger than ${mb} MB.`);
  if (buf.length < 64) throw new HttpError(400, "That file is empty or damaged.");
  const kind = sniffFile(buf);
  if (!kind || (kind.ext === "pdf" && !allowPdf)) throw new HttpError(415, `That file is not a valid ${kinds} file.`);
  return { buf, ...kind };
}

/** Resolves a stored relative path, refusing anything outside the upload directory. */
export function storedPath(relative) {
  const full = path.resolve(config.uploadDir, relative);
  if (!full.startsWith(config.uploadDir + path.sep)) throw new HttpError(400, "Invalid file path.");
  return full;
}

/** Writes a new file under uploads/<folder>/ with an unguessable name; returns the relative path. */
export function storeFile(folder, prefix, upload) {
  const relative = path.join(folder, `${prefix}-${crypto.randomBytes(8).toString("hex")}.${upload.ext}`);
  fs.mkdirSync(path.dirname(storedPath(relative)), { recursive: true });
  fs.writeFileSync(storedPath(relative), upload.buf, { flag: "wx" });
  return relative;
}

export function removeFile(relative) {
  if (!relative) return;
  try {
    fs.unlinkSync(storedPath(relative));
  } catch {
    /* already gone */
  }
}

/** Streams a private file to its authorised viewer. */
export function sendFile(res, relative, { cacheable = true } = {}) {
  const file = storedPath(relative);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new HttpError(404, "File is missing.");
  }
  const ext = path.extname(file).slice(1);
  res.writeHead(200, {
    "Content-Type": MIME_BY_EXT[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": cacheable ? "private, max-age=31536000, immutable" : "private, no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  fs.createReadStream(file).pipe(res);
}
