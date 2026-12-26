import { Loader2, ShieldAlert } from "lucide-react";
import { useAuth } from "./context/AuthContext";
import { useRoute, go } from "./hooks/useRoute";
import { Layout, NAV } from "./layouts/Layout";
import { ChangePasswordPage, LoginPage, SetupPage } from "./pages/AuthPages";
import { DashboardPage } from "./pages/DashboardPage";
import { LivePage } from "./pages/LivePage";
import { DispatchPage } from "./pages/DispatchPage";
import { RidesPage } from "./pages/RidesPage";
import { CaptainDetail, CaptainsPage } from "./pages/CaptainsPage";
import { CustomerDetail, CustomersPage } from "./pages/CustomersPage";
import { PricingPage } from "./pages/PricingPage";
import { FinancePage } from "./pages/FinancePage";
import { PromotionsPage } from "./pages/PromotionsPage";
import { CaseDetail, SupportPage } from "./pages/SupportPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { AdminsPage } from "./pages/AdminsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AuditPage, ProfilePage } from "./pages/MiscPages";

/** Which permission each top-level section needs. */
const SECTION_PERM: Record<string, string> = Object.fromEntries(NAV.flatMap((g) => g.items.map((i) => [i.path.slice(1), i.perm])));

export default function App() {
  const { me, loading, needsSetup, can } = useAuth();
  const { path, parts, query } = useRoute();

  if (loading) return <div className="boot"><Loader2 className="spin" /> Loading TULNAD Management…</div>;
  if (!me) return needsSetup ? <SetupPage /> : <LoginPage />;
  if (me.admin.mustChangePassword) return <ChangePasswordPage forced />;

  const section = parts[0] || "dashboard";
  const needed = SECTION_PERM[section];
  // Land each role on the first section it can use.
  if (section === "dashboard" && !can("dashboard.view")) {
    const first = NAV.flatMap((g) => g.items).find((i) => can(i.perm));
    if (first) { go(first.path); return null; }
  }
  const forbidden = needed && !can(needed);
  const page = forbidden ? (
    <div className="page"><div className="empty big"><ShieldAlert size={28} /><b>You don't have access to this section.</b><span>Ask a Super Admin if you need it.</span></div></div>
  ) : (() => {
    switch (section) {
      case "live": return <LivePage />;
      case "dispatch": return <DispatchPage />;
      case "rides": return <RidesPage initialStatus={query.get("status") || ""} />;
      case "captains": return parts[1] ? <CaptainDetail key={parts[1]} id={parts[1]} /> : <CaptainsPage query={query} />;
      case "customers": return parts[1] ? <CustomerDetail key={parts[1]} id={parts[1]} /> : <CustomersPage />;
      case "pricing": return <PricingPage />;
      case "finance": return <FinancePage />;
      case "promotions": return <PromotionsPage />;
      case "support": return parts[1] ? <CaseDetail key={parts[1]} id={parts[1]} /> : <SupportPage query={query} />;
      case "notifications": return <NotificationsPage />;
      case "admins": return <AdminsPage />;
      case "settings": return <SettingsPage />;
      case "audit": return <AuditPage />;
      case "profile": return <ProfilePage />;
      default: return <DashboardPage />;
    }
  })();
  return <Layout path={path}>{page}</Layout>;
}
