import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useCaptain } from "./context/CaptainContext";
import { AppLayout } from "./layouts/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { StatusPage } from "./pages/StatusPage";
import { DashboardPage } from "./pages/DashboardPage";
import { RidesPage } from "./pages/RidesPage";
import { EarningsPage } from "./pages/EarningsPage";
import { RatingsPage } from "./pages/RatingsPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { SupportPage } from "./pages/SupportPage";

const readRoute = () => window.location.hash.replace(/^#/, "") || "/dashboard";
export const navigate = (path: string) => { window.location.hash = path; };

export default function App() {
  const { captain, loading } = useCaptain();
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const on = () => setRoute(readRoute());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  // Management page uses its own key, independent of captain sessions.
  // Captain review now lives in the Management website (/management/).
  if (route === "/admin") { window.location.replace("/management/"); return null; }
  if (loading) return <div className="boot"><Loader2 className="spin" /> Loading TULNAD Captain…</div>;

  if (!captain) {
    if (route === "/register") return <RegisterPage />;
    return <LoginPage />;
  }
  // Signed in but the application isn't submitted yet → continue the registration wizard.
  if (captain.status === "DRAFT" || route === "/register") return <RegisterPage />;

  const page = (() => {
    switch (route) {
      case "/rides": return <RidesPage />;
      case "/earnings": return <EarningsPage />;
      case "/ratings": return <RatingsPage />;
      case "/notifications": return <NotificationsPage />;
      case "/profile": return <ProfilePage />;
      case "/support": return <SupportPage />;
      case "/status": return <StatusPage />;
      default: return captain.canWork ? <DashboardPage /> : <StatusPage />;
    }
  })();
  return <AppLayout route={route}>{page}</AppLayout>;
}
