import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { get, onAuthLost, post } from "../services/api";
import { realtime } from "../services/realtime";

export type Admin = { id: string; name: string; email: string; role: string; roleLabel: string; region: string | null; status: string; mustChangePassword: boolean; lastLoginAt: number | null };
type Me = { admin: Admin; permissions: string[]; roles: Record<string, string>; permissionCatalogue: Record<string, string>; cities: string[]; vehicleCategories: { key: string; label: string; enabled: boolean }[] };
type Ctx = {
  me: Me | null;
  loading: boolean;
  needsSetup: boolean;
  expired: string | null;
  can: (p: string) => boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  clearExpired: () => void;
};
const AuthContext = createContext<Ctx | null>(null);
export const useAuth = () => {
  const c = useContext(AuthContext);
  if (!c) throw new Error("useAuth outside provider");
  return c;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [expired, setExpired] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setMe(await get<Me>("/auth/me"));
    } catch {
      setMe(null);
      const s = await get<{ needsSetup: boolean }>("/setup").catch(() => ({ needsSetup: false }));
      setNeedsSetup(s.needsSetup);
    }
  }, []);
  useEffect(() => { refresh().finally(() => setLoading(false)); }, [refresh]);
  useEffect(() => onAuthLost((code) => {
    setMe((cur) => {
      if (cur) setExpired(code === "SESSION_EXPIRED" ? "Your session expired after a period of inactivity. Please sign in again." : "You've been signed out. Please sign in again.");
      return null;
    });
  }), []);
  useEffect(() => {
    if (me) realtime.start();
    else realtime.stop();
  }, [me?.admin.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const logout = async () => {
    await post("/auth/logout").catch(() => undefined);
    setMe(null);
  };
  return (
    <AuthContext.Provider value={{ me, loading, needsSetup, expired, can: (p) => Boolean(me?.permissions.includes(p)), refresh, logout, clearExpired: () => setExpired(null) }}>
      {children}
    </AuthContext.Provider>
  );
}
