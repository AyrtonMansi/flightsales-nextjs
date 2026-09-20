'use client';
import { useState, useEffect } from "react";
import { useAuth, useProfile, useSavedAircraft, fetchAircraftById, fetchDealerById } from "../lib/hooks";
import { onToast } from "../lib/toast";
import { installErrorLogger } from "../lib/errorLogger";
import { Icons } from "./Icons";
import Nav from "./Nav";
import MobileSubBar from "./MobileSubBar";
import Footer from "./Footer";
import dynamic from "next/dynamic";
import HomePage from "./pages/HomePage";
import BuyPage from "./pages/BuyPage";
import LoginPage from "./pages/LoginPage";

// Heavy / rarely-first-visit pages get lazy-loaded so they don't bloat
// the shared bundle that every route ships. Root cause of the 249 kB
// First Load JS was that this shell statically imported every page —
// webpack put them all in one chunk. Splitting drops the shell to
// ~140 kB and loads each heavy page only when the user navigates.
//
// Pages kept eager: Home, Buy, Login — those are the entry-point
// routes most visitors hit first. Splitting them would cause a flash
// on first paint with no upside.
const ListingDetail   = dynamic(() => import("./pages/ListingDetail"));
const SellPage        = dynamic(() => import("./pages/SellPage"));
const DashboardPage   = dynamic(() => import("./pages/DashboardPage"));
const BusinessDashboardPage = dynamic(() => import("./pages/BusinessDashboardPage"));
const BusinessOnboarding    = dynamic(() => import("./onboarding/BusinessOnboarding"));
const AdminPage       = dynamic(() => import("./pages/AdminPage"));
const RefundsPage     = dynamic(() => import("./pages/RefundsPage"));
const PartnersPage    = dynamic(() => import("./pages/PartnersPage"));
const AboutPage       = dynamic(() => import("./pages/AboutPage"));
const PricingPage     = dynamic(() => import("./pages/PricingPage"));
const NewsPage        = dynamic(() => import("./pages/NewsPage"));
const ContactPage     = dynamic(() => import("./pages/ContactPage"));
const DealersPage     = dynamic(() => import("./pages/DealersPage"));
const DealerDetailPage = dynamic(() => import("./pages/DealerDetailPage"));

// ============================================================
// FLIGHTSALES.COM.AU — PRODUCTION AVIATION MARKETPLACE
// ============================================================

// --- DATA LAYER ---

// --- UTILITY FUNCTIONS ---
const formatPrice = (p) => p >= 1000000 ? `$${(p/1000000).toFixed(1)}M` : `$${(p/1000).toFixed(0)}K`;

const getCategoryDisplayName = (category) => {
  const mapping = {
    "Single Engine Piston": "Piston",
    "Multi Engine Piston": "Piston",
    "Turboprop": "Turboprop",
    "Light Jet": "Jet",
    "Midsize Jet": "Jet",
    "Heavy Jet": "Jet",
    "Helicopter": "Helicopter",
    "Gyrocopter": "Gyrocopter",
    "Ultralight": "Ultralight",
    "LSA": "LSA",
    "Warbird": "Warbird",
    "Glider": "Glider",
    "Amphibious/Seaplane": "Amphibious"
  };
  return mapping[category] || category;
};

// --- SVG ICONS ---

// --- AIRCRAFT IMAGES (verified aviation only) ---

// --- AIRCRAFT IMAGE COMPONENT ---


// --- CSS ---
// Note: web fonts (Inter, Fraunces) are loaded via <link> tags in src/app/layout.jsx.
// They cannot be @import'd here because React server-renders the apostrophes as
// HTML entities (&#x27;) inside <style> tags, which breaks the CSS parser AND
// causes a hydration mismatch.

// --- LOADING SKELETON COMPONENTS ---

// --- EMPTY STATE COMPONENT ---
// --- MOBILE FILTER BOTTOM SHEET ---



// QUICK-LOOK MODAL — preview a listing without leaving the grid

// COMPARE DRAWER — sticky bottom bar with up to 3 listings


// --- PAGES ---





// DEALER DETAIL — storefront page with all the dealer's listings









// --- APP ---
export default function FlightSalesApp({
  children,
  initialPage = "home",
  initialListing = null,
  initialListingId = null,
  initialDealer = null,
  initialDealerId = null,
  initialHomeData = null,
} = {}) {
  const [page, setPage] = useState(initialPage);
  useEffect(() => {
    if (page === initialPage) return;
    const titles = { home: 'Australia’s aircraft marketplace', buy: 'Aircraft for sale', sell: 'Sell your aircraft', dealers: 'Aircraft dealers', news: 'Aviation news', about: 'About FlightSales', contact: 'Contact us', login: 'Sign in', dashboard: 'My FlightSales', admin: 'Operations', pricing: 'Pricing', partners: 'Aviation services', refunds: 'Refunds & cancellations' };
    if (titles[page]) document.title = `${titles[page]} | FlightSales`;
  }, [page, initialPage]);
  // Which dashboard tab to land on. Lifted up from DashboardPage so the
  // Nav dropdown / mobile drawer can deep-link to a specific tab
  // (Saved → 'saved', My listings → 'listings') rather than always
  // dumping the user on Overview.
  const [dashboardTab, setDashboardTab] = useState('overview');
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (['overview', 'saved', 'listings', 'enquiries', 'profile'].includes(tab)) setDashboardTab(tab);
  }, []);
  // Seed selected entities from server-side props when the route provides them
  // (e.g. /listings/[id] passes the full listing). Falls back to a client fetch
  // when only an id was given.
  const [selectedListing, setSelectedListingRaw] = useState(initialListing);
  const [selectedDealer, setSelectedDealer] = useState(initialDealer);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [searchFilters, setSearchFilters] = useState(null);

  // Real auth
  const { user: authUser, loading: authLoading, signIn, signUp, signInWithGoogle, signOut, resetPassword } = useAuth();
  const { profile } = useProfile(authUser?.id);

  // Client-side fallback: when a route gave us only the id (no full row),
  // fetch the entity once on mount.
  useEffect(() => {
    let cancelled = false;
    if (initialListingId && !selectedListing) {
      fetchAircraftById(initialListingId)
        .then((data) => { if (!cancelled && data) setSelectedListingRaw(data); });
    }
    if (initialDealerId && !selectedDealer) {
      fetchDealerById(initialDealerId)
        .then((data) => { if (!cancelled && data) setSelectedDealer(data); });
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Browser back/forward → keep React page state in sync with URL.
  // Without this, popping back from /listings/abc would update the address bar
  // but leave the SPA showing the listing-detail view.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePop = () => {
      const path = window.location.pathname;
      if (path === "/" || path === "") return setPage("home");
      if (path === "/buy") return setPage("buy");
      if (path === "/sell") return setPage("sell");
      if (path === "/dealers") return setPage("dealers");
      if (path.startsWith("/dealers/")) {
        const id = path.split("/")[2];
        if (id) {
          fetchDealerById(id)
            .then((data) => { if (data) { setSelectedDealer(data); setPage("dealer-detail"); } });
        }
        return;
      }
      if (path.startsWith("/listings/")) {
        const id = path.split("/")[2];
        if (id) {
          fetchAircraftById(id)
            .then((data) => { if (data) { setSelectedListingRaw(data); setPage("detail"); } });
        }
        return;
      }
      if (path === "/dashboard") return setPage("dashboard");
      if (path === "/admin") return setPage("admin");
      if (path === "/login") return setPage("login");
      if (path === "/news") return setPage("news");
      if (path === "/about") return setPage("about");
      if (path === "/contact") return setPage("contact");
      if (path === "/partners") return setPage("partners");
      if (path === "/pricing") return setPage("pricing");
      if (path === "/refunds") return setPage("refunds");
      // Server-rendered content routes need the router to restore their content.
      if (["/terms", "/privacy"].includes(path) || path.startsWith("/news/")) window.location.reload();
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  // Construct a user object compatible with all child components
  const user = authUser ? {
    id: authUser.id,
    email: authUser.email,
    email_confirmed_at: authUser.email_confirmed_at,
    app_metadata: authUser.app_metadata,
    full_name: profile?.full_name || authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'User',
    phone: profile?.phone || '',
    location: profile?.location || '',
    // Role priority: explicit profiles.role column > is_dealer flag > private default.
    // Hardcoded admin email check has been removed — admins must be flagged via profiles.role = 'admin' in the DB.
    role: profile?.role === 'admin' ? 'admin' : (profile?.is_dealer ? 'dealer' : 'private'),
    // Business-account state — drives onboarding redirect + pending banner.
    // Fall back to auth metadata if profile hasn't been created yet (race on signup).
    account_type: profile?.account_type || authUser.user_metadata?.account_type || 'private',
    // Fall back to auth metadata if profile hasn't been created yet (race on signup).
    pending_dealer: !!profile?.pending_dealer || authUser.user_metadata?.account_type === 'business',
    // ABN verification — required for business accounts to be granted
    // dealer role. Surfaced here so SellPage / BusinessDashboardPage gate
    // unverified business accounts before any listing or bulk-import path.
    abn: profile?.abn || null,
    abn_verified_at: profile?.abn_verified_at || null,
    abn_business_name: profile?.abn_business_name || null,
    abn_entity_type: profile?.abn_entity_type || null,
    abn_status: profile?.abn_status || null,
    abn_gst_registered: !!profile?.abn_gst_registered,
    abn_postcode: profile?.abn_postcode || null,
    abn_state: profile?.abn_state || null,
    subscription_plan: profile?.subscription_plan || 'hobby',
    subscription_status: profile?.subscription_status || 'inactive',
    avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(profile?.full_name || authUser.email || 'User')}&background=0a0a0a&color=fff`,
    created_at: authUser.created_at
  } : null;

  // Real saved aircraft
  const { savedIds, savedListings, toggleSave } = useSavedAircraft(authUser?.id);

  const setSelectedListing = (l) => {
    setSelectedListingRaw(l);
    setPage("detail");
    if (typeof window !== "undefined") {
      window.history.pushState({}, "", `/listings/${l.id}`);
      window.scrollTo(0, 0);
    }
  };

  // Mapping from internal page state to real URLs. Used to keep the browser
  // URL in sync as the user navigates inside the SPA so each page has a
  // shareable, refreshable address.
  const PAGE_URL = {
    home: "/",
    buy: "/buy",
    sell: "/sell",
    dealers: "/dealers",
    news: "/news",
    about: "/about",
    contact: "/contact",
    pricing: "/pricing",
    login: "/login",
    dashboard: "/dashboard",
    admin: "/admin",
    partners: "/partners",
    refunds: "/refunds",
  };

  const setPageWrap = (p) => {
    setPage(p);
    setSelectedListingRaw(null);
    setMobileOpen(false);
    if (typeof window !== "undefined") {
      const url = PAGE_URL[p];
      if (url && window.location.pathname !== url) {
        window.history.pushState({}, "", url);
      }
      window.scrollTo(0, 0);
    }
  };

  // Demo mode for testing dashboards without auth. Disabled in production
  // builds — RLS would reject any actual writes anyway, but we don't want
  // a hidden client-side admin path on the live site.
  const DEMO_ENABLED = process.env.NODE_ENV !== 'production';
  const [demoUser, setDemoUser] = useState(null);
  const effectiveUser = demoUser || user;

  const loginDemo = (role) => {
    if (!DEMO_ENABLED) return;
    setDemoUser({
      id: 'demo-' + role,
      email: role + '@flightsales.demo',
      full_name: 'Demo ' + role.charAt(0).toUpperCase() + role.slice(1),
      role: role,
      created_at: new Date().toISOString(),
    });
    setPage(role === 'admin' ? 'admin' : 'dashboard');
  };

  // Auth-gate redirects (run as side effects, never during render)
  useEffect(() => {
    if (authLoading && !demoUser) return; // wait for session to resolve
    if (page === 'dashboard' && !authUser && !demoUser) setPage('login');
    if (page === 'dashboard' && effectiveUser?.role === 'admin') setPage('admin');
    if (page === 'admin' && effectiveUser?.role !== 'admin') setPage(authUser || demoUser ? 'dashboard' : 'login');
    // Business accounts that haven't ABN-verified yet land on the
    // dashboard, which renders the ABN-gate card as its only content
    // (BusinessDashboardPage handles that natively). The previous
    // implementation force-redirected them to /onboarding, but the
    // "skip" button then bounced straight back here — a no-escape
    // loop. Skipping the redirect entirely is cleaner: one gate, one
    // surface. /onboarding stays reachable from the post-signup
    // success state for users who want the dedicated wizard view.
    if (page === 'onboarding') {
      if (!authUser && !demoUser) setPage('login');
      else if (effectiveUser?.role === 'dealer' || effectiveUser?.abn_verified_at) {
        setPage('dashboard');
      }
    }
  }, [page, authUser, authLoading, effectiveUser?.role, effectiveUser?.account_type, effectiveUser?.abn_verified_at, demoUser]);

  const onSave = async (id) => {
    if (!authUser) { setToast("Sign in to save aircraft"); return; }
    const isSaved = await toggleSave(id);
    setToast(isSaved ? "Added to watchlist" : "Removed from watchlist");
  };

  useEffect(() => {
    if (toast) { const t = setTimeout(() => setToast(null), 2500); return () => clearTimeout(t); }
  }, [toast]);

  // Subscribe to the global toast bus so any module (including non-React
  // hooks/utility code that can't reach setToast directly) can surface
  // user-facing messages without prop-drilling.
  useEffect(() => onToast(setToast), []);

  // Install global error logger once on mount. No-op without
  // NEXT_PUBLIC_SENTRY_DSN — falls back to console warnings in dev.
  useEffect(() => { installErrorLogger(); }, []);

  const getBreadcrumbs = () => {
    const crumbs = { home: [], buy: [['home', 'Home'], ['buy', 'Buy Aircraft']], detail: [['home', 'Home'], ['buy', 'Buy Aircraft'], ['detail', 'Aircraft Details']], sell: [['home', 'Home'], ['sell', 'Sell Aircraft']], dealers: [['home', 'Home'], ['dealers', 'Dealers']], news: [['home', 'Home'], ['news', 'News']], about: [['home', 'Home'], ['about', 'About Us']], contact: [['home', 'Home'], ['contact', 'Contact']], login: [['home', 'Home'], ['login', 'Sign In']], dashboard: [['home', 'Home'], ['dashboard', 'Dashboard']], admin: [['home', 'Home'], ['admin', 'Admin']] };
    return crumbs[page] || [];
  };

  const Breadcrumbs = () => {
    const crumbs = getBreadcrumbs();
    if (crumbs.length === 0) return null;
    return (
      <div className="fs-container" style={{ paddingTop: 12, paddingBottom: 8 }}>
        <nav aria-label="Breadcrumb" style={{ fontSize: 13, color: 'var(--fs-gray-500)', display: 'flex', alignItems: 'center', gap: 8 }}>
          {crumbs.map(([p, label], i) => (
            <span key={p} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {i > 0 && <span>{Icons.chevronRight}</span>}
              {i === crumbs.length - 1 ? <span aria-current="page">{label}</span> : <button onClick={() => setPageWrap(p)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: i === crumbs.length - 1 ? 'var(--fs-gray-900)' : 'var(--fs-gray-500)', fontWeight: i === crumbs.length - 1 ? 600 : 400, fontSize: 13 }}>{label}</button>}
            </span>
          ))}
        </nav>
      </div>
    );
  };

  return (
    <>
      <a className="fs-skip-link" href="#main-content">Skip to content</a>
      <Nav page={page} setPage={setPageWrap} setMobileOpen={setMobileOpen} mobileOpen={mobileOpen} user={user} signOut={signOut} setDashboardTab={setDashboardTab} />
      {/* "Sell aircraft →" is a promotional shortcut, so it's wrong on
          pages where it's either redundant (the user is already on Sell)
          or simply out of place (login's a focused conversion surface —
          same reasoning the breadcrumb strip below is already excluded
          for; dashboard/admin/onboarding are logged-in utility contexts,
          not browsing/marketing ones). */}
      {!['sell', 'login', 'dashboard', 'admin', 'onboarding'].includes(page) && (
        <MobileSubBar setPage={setPageWrap} />
      )}
      {/* No breadcrumbs on home (is the root), detail (has its own back
          affordance), or login (focused conversion surface — the strip
          reads as clutter above the split-screen panel, and the form
          column already carries "← Back to home"). */}
      {page !== 'home' && page !== 'detail' && page !== 'login' && <Breadcrumbs />}

      <main id="main-content" className={`fs-page fs-page-${page}`} tabIndex={-1}>
      {page === initialPage && children}
      {page === "home" && <HomePage setPage={setPageWrap} setSelectedListing={setSelectedListing} savedIds={savedIds} savedListings={savedListings} onSave={onSave} setSearchFilters={setSearchFilters} initialHomeData={initialHomeData} />}
      {page === "buy" && <BuyPage setSelectedListing={setSelectedListing} savedIds={savedIds} onSave={onSave} initialFilters={searchFilters} user={user} setPage={setPageWrap} />}
      {page === "detail" && <ListingDetail listing={selectedListing} onBack={() => setPageWrap("buy")} savedIds={savedIds} onSave={onSave} user={user} onSelectDealer={(d) => { setSelectedDealer(d); setPage("dealer-detail"); if (typeof window !== "undefined" && d?.id) { window.history.pushState({}, "", `/dealers/${d.id}`); } window.scrollTo(0, 0); }} />}
      {page === "sell" && <SellPage user={user} setPage={setPageWrap} />}
      {page === "dealers" && <DealersPage setPage={setPageWrap} onSelectDealer={(d) => { setSelectedDealer(d); setPage("dealer-detail"); if (typeof window !== "undefined" && d?.id) { window.history.pushState({}, "", `/dealers/${d.id}`); } window.scrollTo(0, 0); }} />}
      {page === "dealer-detail" && <DealerDetailPage dealer={selectedDealer} onBack={() => setPageWrap("dealers")} setSelectedListing={setSelectedListing} savedIds={savedIds} onSave={onSave} />}
      {page === "news" && <NewsPage />}
      {page === "about" && <AboutPage />}
      {page === "contact" && <ContactPage />}
      {page === "refunds" && <RefundsPage />}
      {page === "partners" && <PartnersPage />}
      {page === "pricing" && <PricingPage />}
      {page === "login" && <LoginPage setPage={setPageWrap} signIn={signIn} signUp={signUp} signInWithGoogle={signInWithGoogle} resetPassword={resetPassword} loginDemo={loginDemo} />}
      {/* Business onboarding — single-step ABN verification card.
          Stamps account_type='business' on mount and presents the
          ABN verifier. Once verified, /api/abn-verify flips role to
          'dealer' and the page reloads into the dealer dashboard. */}
      {page === "onboarding" && effectiveUser && (
        <BusinessOnboarding
          user={effectiveUser}
          onComplete={() => setPageWrap('dashboard')}
        />
      )}
      {/* Dealer dashboard for verified dealers; private dashboard for
          everyone else (private + pending business sellers — they get
          the pending banner instead of the business dashboard). */}
      {page === "dashboard" && effectiveUser && effectiveUser.role === 'dealer' && (
        <BusinessDashboardPage
          user={effectiveUser}
          setPage={setPageWrap}
          signOut={signOut}
          onSelectListing={setSelectedListing}
        />
      )}
      {page === "dashboard" && effectiveUser && effectiveUser.role !== 'admin' && effectiveUser.role !== 'dealer' && (
        <DashboardPage
          user={effectiveUser}
          setPage={setPageWrap}
          signOut={signOut}
          savedIds={savedIds}
          savedListings={savedListings}
          onSave={onSave}
          onSelectListing={setSelectedListing}
          activeTab={dashboardTab}
          setActiveTab={setDashboardTab}
        />
      )}
      {page === "admin" && effectiveUser?.role === 'admin' && <AdminPage user={effectiveUser} setPage={setPageWrap} signOut={signOut} />}

      </main>
      <Footer />

      {toast && (
        <div role="status" aria-live="polite" className="fs-toast">
          {Icons.check} {toast}
        </div>
      )}
    </>
  );
}
