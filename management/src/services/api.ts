// Typed-enough client for /api/mgmt. A 401 with SESSION_EXPIRED/NO_SESSION notifies the app to show login.
export class ApiError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}
type Listener = (reason: string) => void;
const authListeners = new Set<Listener>();
export const onAuthLost = (fn: Listener) => { authListeners.add(fn); return () => { authListeners.delete(fn); }; };

export async function request<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "X-Tulnad-Client": "web" };
  let payload: BodyInit | undefined;
  if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "Can't reach the Tulnad server. Check your connection.");
  }
  const data = (res.headers.get("content-type") || "").includes("json") ? await res.json() : null;
  if (!res.ok) {
    const { error, ...extra } = data || {};
    if (res.status === 401 && !url.includes("/auth/login") && !url.includes("/setup")) authListeners.forEach((fn) => fn(String(extra.code || "NO_SESSION")));
    throw new ApiError(res.status, error || `Request failed (${res.status}).`, extra);
  }
  return data as T;
}
export const get = <T = any>(url: string) => request<T>("GET", `/api/mgmt${url}`);
export const post = <T = any>(url: string, body: unknown = {}) => request<T>("POST", `/api/mgmt${url}`, body);
export const put = <T = any>(url: string, body: unknown = {}) => request<T>("PUT", `/api/mgmt${url}`, body);
export const patch = <T = any>(url: string, body: unknown = {}) => request<T>("PATCH", `/api/mgmt${url}`, body);
export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Builds a query string, dropping empty values. */
export const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return p.length ? `?${p.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&")}` : "";
};
