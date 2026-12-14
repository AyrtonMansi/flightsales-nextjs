'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../lib/hooks/auth';
import { dashboardPath } from '../lib/accountPaths';
import { useProfile } from '../lib/hooks/profile';
import { useSavedAircraft } from '../lib/hooks/saves';
import { onToast } from '../lib/toast';
import { installErrorLogger } from '../lib/errorLogger';
import { PAGE_URL, pageFromPathname, listingPath, dealerPath } from '../lib/routes';
import { Icons } from './Icons';
import Nav from './Nav';
import MobileSubBar from './MobileSubBar';
import Breadcrumbs from './Breadcrumbs';

// Application shell, mounted once in the root layout.
//
// Owns everything that must survive a route change: the auth session, the
// signed-in user's profile and watchlist, the toast, and the site chrome
// (nav, breadcrumbs, footer). Routes themselves are ordinary Next.js pages —
// each renders its own view and reads what it needs from `useApp()`.
//
// Navigation always goes through the Next router, so every page has a real
// URL, its own metadata, its own code-split bundle and native back/forward.

const AppContext = createContext(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}

// Pages where the mobile "Sell aircraft" shortcut is redundant or out of
// place (already selling, a focused sign-in surface, or signed-in tooling).
const NO_SUBBAR = new Set(['sell', 'login', 'dashboard', 'admin', 'auth']);

// Demo accounts let developers open the dashboards without a Supabase
// project. They never exist in a production build — RLS would reject any
// write anyway, but a hidden client-side admin path has no place on the
// live site.
const DEMO_ENABLED = process.env.NODE_ENV !== 'production';

// `footer` is a server-rendered slot: the footer links into every landing
// page, and building those links needs the manufacturer catalogue, which
// should not ship to the browser.
export default function AppProvider({ children, footer = null }) {
  const router = useRouter();
  const pathname = usePathname() || '/';
  const page = pageFromPathname(pathname);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [demoUser, setDemoUser] = useState(null);

  const { user: authUser, loading: authLoading, signIn, signUp, signInWithGoogle, signOut, resetPassword } = useAuth();
  const { profile, loading: profileLoading, error: profileError, refetch: reloadProfile, updateProfile: persistProfile } = useProfile(authUser?.id);
  const { savedIds, savedListings, toggleSave } = useSavedAircraft(profile && !profile.suspended_at ? profile.id : null);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => { setMobileOpen(false); }, [pathname]);

  useEffect(() => onToast(setToast), []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  // No-op without NEXT_PUBLIC_SENTRY_DSN; console warnings in development.
  useEffect(() => { installErrorLogger(); }, []);

  const user = useMemo(() => {
    if (!authUser || !profile || profile.suspended_at) return null;
    const meta = authUser.user_metadata || {};
    return {
      id: authUser.id,
      email: authUser.email,
      email_confirmed_at: authUser.email_confirmed_at,
      app_metadata: authUser.app_metadata,
      full_name: profile?.full_name || meta.full_name || authUser.email?.split('@')[0] || 'User',
      phone: profile?.phone || '',
      location: profile?.location || '',
      // Role comes only from the database row. Admins are flagged with
      // profiles.role = 'admin'; nothing client-side can grant it.
      role: profile.role === 'admin' ? 'admin' : (profile.is_dealer || profile.role === 'dealer' ? 'dealer' : 'private'),
      account_type: profile.account_type === 'business' ? 'business' : 'private',
      pending_dealer: !!profile.pending_dealer,
      dealer_id: profile.dealer_id || null,
      // ABN verification gates business accounts before any listing or
      // bulk-import path.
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
      created_at: authUser.created_at,
    };
  }, [authUser, profile]);

  const effectiveUser = demoUser || user;
  const updateProfile = useCallback(async (updates) => {
    if (!demoUser) return persistProfile(updates);
    setDemoUser(current => current && { ...current, ...updates });
  }, [demoUser, persistProfile]);
  const unavailable = !demoUser && !!authUser && (profileError || !!profile?.suspended_at);
  // The session is known, and (for a signed-in user) so is their role.
  const sessionReady = !!demoUser || (!authLoading && (!authUser || !profileLoading));

  const navigate = useCallback((target) => {
    const url = PAGE_URL[target] || (typeof target === 'string' && target.startsWith('/') ? target : null);
    setMobileOpen(false);
    if (url) router.push(url);
  }, [router]);

  const openListing = useCallback((listing) => {
    if (listing?.id) router.push(listingPath(listing));
  }, [router]);

  const openDealer = useCallback((dealer) => {
    if (dealer?.id) router.push(dealerPath(dealer));
  }, [router]);

  const loginDemo = useCallback((role) => {
    if (!DEMO_ENABLED || authUser) return;
    setDemoUser({
      demo: true,
      id: `demo-${role}`,
      email: `${role}@flightsales.demo`,
      full_name: `Demo ${role.charAt(0).toUpperCase()}${role.slice(1)}`,
      role: role === 'business' ? 'private' : role,
      account_type: role === 'business' ? 'business' : 'private',
      created_at: new Date().toISOString(),
    });
    router.push(role === 'admin' ? '/admin' : '/dashboard');
  }, [router, authUser]);

  // Suppress the login redirect only while leaving the current workspace.
  // A sign-out from a public page must never suppress a later Back navigation.
  const leavingWorkspace = useRef(null);
  const handleSignOut = useCallback(async () => {
    if (leavingWorkspace.current) return;
    if (page === 'dashboard' || page === 'admin') leavingWorkspace.current = page;
    setToast(null);
    try {
      if (authUser) await signOut();
      setDemoUser(null);
    } catch {
      leavingWorkspace.current = null;
      setToast('Could not sign out. Check your connection and try again.');
      return;
    }
    if (leavingWorkspace.current === page) router.replace('/');
  }, [authUser, signOut, page, router]);
  useEffect(() => {
    if (leavingWorkspace.current !== page) leavingWorkspace.current = null;
  }, [page]);

  // Account-area guards. Run as effects (never during render) and only once
  // the session and role are known, so a signed-in admin is not bounced
  // through the wrong dashboard while their profile loads.
  useEffect(() => {
    if (!sessionReady || leavingWorkspace.current === page || unavailable) return;
    if (page === 'dashboard') {
      if (!effectiveUser) {
        const next = dashboardPath(new URLSearchParams(window.location.search).get('tab'));
        router.replace('/login?next=' + encodeURIComponent(next));
      }
      else if (effectiveUser.role === 'admin') router.replace('/admin');
    } else if (page === 'admin' && effectiveUser?.role !== 'admin') {
      router.replace(effectiveUser ? '/dashboard' : '/login');
    }
  }, [page, sessionReady, effectiveUser, router, unavailable]);

  const onSave = useCallback(async (id) => {
    if (!user) { setToast('Sign in to save aircraft'); return; }
    try {
      const isSaved = await toggleSave(id);
      if (isSaved !== null) setToast(isSaved ? 'Added to watchlist' : 'Removed from watchlist');
    } catch {
      setToast('Could not update your watchlist. Please try again.');
    }
  }, [user, toggleSave]);

  const value = useMemo(() => ({
    page,
    user,
    effectiveUser,
    sessionReady,
    authLoading,
    signIn, signUp, signInWithGoogle, resetPassword,
    signOut: handleSignOut,
    loginDemo,
    savedIds, savedListings, onSave,
    navigate, openListing, openDealer,
    updateProfile,
    showToast: setToast,
  }), [
    page, user, effectiveUser, sessionReady, authLoading,
    signIn, signUp, signInWithGoogle, resetPassword, handleSignOut, loginDemo,
    savedIds, savedListings, onSave, navigate, openListing, openDealer, updateProfile,
  ]);

  const toastNode = toast && (
    <div role="status" aria-live="polite" className="fs-toast">
      {toast}
    </div>
  );

  // The auth hand-off pages (/auth/callback, /auth/reset-password) are
  // focused, full-screen steps that bring their own <main>.
  if (page === 'auth' || pathname === '/operations/intake') {
    return <AppContext.Provider value={value}>{children}{toastNode}</AppContext.Provider>;
  }

  return (
    <AppContext.Provider value={value}>
      <a className="fs-skip-link" href="#main-content">Skip to content</a>
      <Nav
        page={page}
        setPage={navigate}
        setMobileOpen={setMobileOpen}
        mobileOpen={mobileOpen}
        user={effectiveUser}
        signOut={handleSignOut}
      />
      {!NO_SUBBAR.has(page) && <MobileSubBar />}
      <Breadcrumbs />
      <main id="main-content" className={`fs-page fs-page-${page}`} tabIndex={-1}>
        {unavailable && ['admin', 'sell', 'dashboard', 'login'].includes(page) ? (
          <section className="fs-container" style={{paddingBlock:64}} role="alert">
            <h1>{profileError ? 'Account temporarily unavailable' : 'Account suspended'}</h1>
            <p>{profileError ? 'We couldn’t load your account. Try again to continue.' : 'Please contact FlightSales support for help with your account.'}</p>
            {profileError && <button type="button" className="fs-btn-primary" onClick={reloadProfile}>Try again</button>}
            <button type="button" className="fs-btn-outline" onClick={handleSignOut}>Sign out</button>
          </section>
        ) : children}
      </main>
      {footer}
      {toastNode}
    </AppContext.Provider>
  );
}
