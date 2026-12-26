import { useEffect, useState } from "react";

/** Hash router: "#/captains/abc?status=X" → { path: "/captains/abc", parts: ["captains","abc"], query }. */
export function parseHash() {
  const raw = window.location.hash.replace(/^#/, "") || "/dashboard";
  const [path, q = ""] = raw.split("?");
  return { path, parts: path.split("/").filter(Boolean), query: new URLSearchParams(q) };
}
export function useRoute() {
  const [r, setR] = useState(parseHash);
  useEffect(() => {
    const on = () => setR(parseHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return r;
}
export const go = (path: string) => { window.location.hash = path; };
