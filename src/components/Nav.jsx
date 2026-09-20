'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icons } from './Icons';
import { useDialog } from '../lib/useDialog';
import NotificationBell from './NotificationBell';

// Top bar plus mobile drawer. Single source of truth for both layouts —
// the desktop horizontal nav and the mobile slide-in menu render from the
// same JSX so item parity stays automatic.
//
// Mobile drawer fixes vs prior version:
//   - Single full-viewport panel (was two absolute panels overlapping at
//     top:64px, which is why "Buy" was hidden under "Sell" on some renders)
//   - Solid white background that fully covers the page below (was
//     transparent so the underlying page bled through at the bottom)
//   - Slide-in transition + click-outside backdrop + body scroll lock
//   - Browse / Account section dividers
//   - Sign-out, Dashboard, Saved, My Listings reachable from the drawer
//     (used to be desktop-dropdown only — invisible on mobile)
const Nav = ({ page, setPage, setMobileOpen, mobileOpen, user, signOut, setDashboardTab }) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);
  const drawerRef = useRef(null);
  useDialog({ open: mobileOpen, onClose: () => setMobileOpen(false), containerRef: drawerRef });

  // Jump to /dashboard but pre-select a specific tab so Saved / My listings /
  // Dashboard each land where the user expects rather than always dumping
  // them on Overview.
  const goDashboard = (tab) => () => {
    if (setDashboardTab) setDashboardTab(tab);
    setPage('dashboard');
    setDropdownOpen(false);
    setMobileOpen(false);
  };

  // Desktop avatar dropdown — close on click-outside.
  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const go = (target) => (event) => {
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event?.preventDefault(); setPage(target); setMobileOpen(false); setDropdownOpen(false);
  };
  const handleSignOut = async () => {
    if (signOut) await signOut();
    setPage('home');
    setMobileOpen(false);
  };

  const browseItems = [
    { id: 'buy', label: 'Buy aircraft', icon: Icons.search },
    { id: 'sell', label: 'Sell aircraft', icon: Icons.tag },
    { id: 'dealers', label: 'Dealers', icon: Icons.user },
    { id: 'news', label: 'News', icon: Icons.file },
  ];

  return (
    <>
      <nav className="fs-nav" aria-label="Primary navigation">
        <div className="fs-container fs-nav-inner">
          <Link href="/"
            className="fs-nav-logo"
            onClick={go('home')}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go('home')(e); } }}
            role="link"
            tabIndex={0}
            aria-label="FlightSales — home"
          >
            {/* Brand lockup — the vetted Bootstrap `airplane-fill` mark
                (MIT, a true commercial-airliner planform, not Lucide's
                paper-plane "send" glyph) set into a solid accent tile.
                The tile reads as a real brand mark rather than a bare
                inline icon; the plane is rotated 45° so it ascends
                (lift / take-off) instead of pointing straight up. Reusing
                the vetted path avoids the hand-drawn-silhouette distortion
                that bit earlier logo attempts.
                Source: https://icons.getbootstrap.com/icons/airplane-fill/ */}
            <span className="fs-nav-logo-tile" aria-hidden="true">
              <svg className="fs-nav-logo-mark" width="17" height="17" viewBox="0 0 16 16" fill="currentColor">
                <path d="M6.428 1.151C6.708.591 7.213 0 8 0s1.292.592 1.572 1.151C9.861 1.73 10 2.431 10 3v3.691l5.17 2.585a1.5 1.5 0 0 1 .83 1.342V12a.5.5 0 0 1-.582.493l-5.507-.918-.375 2.253 1.318 1.318A.5.5 0 0 1 10.5 16h-5a.5.5 0 0 1-.354-.854l1.319-1.318-.376-2.253-5.507.918A.5.5 0 0 1 0 12v-1.382a1.5 1.5 0 0 1 .83-1.342L6 6.691V3c0-.568.14-1.271.428-1.849Z" />
              </svg>
            </span>
            <span className="fs-nav-logo-text">
              FlightSales<span className="fs-nav-logo-tld">.com.au</span>
            </span>
          </Link>

          {/* Desktop nav links — hidden under 768px via CSS */}
          <div className="fs-nav-links">
            {browseItems.slice(0, 4).map(item => (
              <a href={`/${item.id}`}
                key={item.id}
                aria-current={page === item.id ? 'page' : undefined}
                className={`fs-nav-link${page === item.id ? ' active' : ''}`}
                onClick={go(item.id)}
              >
                {item.label.replace(' aircraft', '')}
              </a>
            ))}
          </div>

          {/* Desktop actions — hidden under 768px via CSS */}
          <div className="fs-nav-actions">
            {user ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <NotificationBell user={user} setPage={setPage} />
                <div ref={dropdownRef} style={{ position: 'relative' }}>
                  <button
                    className="fs-nav-avatar-btn"
                    aria-label="Account menu" aria-expanded={dropdownOpen} aria-controls="fs-account-menu"
                    onKeyDown={e => { if (e.key === 'Escape') setDropdownOpen(false); }}
                    onClick={() => setDropdownOpen(!dropdownOpen)}
                  >
                    <img
                      src={user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.full_name || user.email || 'U')}&background=0a0a0a&color=fff`}
                      alt={user.full_name || user.email}
                    />
                    <span>{user.full_name?.split(' ')[0] || user.email?.split('@')[0]}</span>
                  </button>
                  {dropdownOpen && (
                    <div className="fs-nav-dropdown" id="fs-account-menu" onKeyDown={e => { if (e.key === 'Escape') { setDropdownOpen(false); dropdownRef.current?.querySelector('button')?.focus(); } }}>
                      <button onClick={goDashboard('overview')}>Dashboard</button>
                      <button onClick={goDashboard('saved')}>Saved aircraft</button>
                      <button onClick={goDashboard('listings')}>My listings</button>
                      <div className="fs-nav-dropdown-sep" />
                      <button className="danger" onClick={handleSignOut}>Sign out</button>
                    </div>
                  )}
                </div>
                <button className="fs-nav-btn fs-nav-btn-primary" onClick={go('sell')}>List Aircraft</button>
              </div>
            ) : (
              <>
                <a href="/dashboard?tab=saved" className="fs-nav-saved" aria-label="Saved aircraft">{Icons.heart}<span>Saved</span></a>
                <button className="fs-nav-btn fs-nav-btn-ghost" onClick={go('login')}>Sign in</button>
                <button className="fs-nav-btn fs-nav-btn-primary" onClick={go('sell')}>List Aircraft</button>
              </>
            )}
          </div>

          {/* Mobile shortcut row — sits next to the burger so the user
              can hit the notification bell + their profile without
              opening the drawer. Hidden on desktop (the desktop
              actions block already carries them). */}
          <div className="fs-nav-mobile-shortcuts">
            {user && <NotificationBell user={user} setPage={setPage} />}
            <button
              type="button"
              className="fs-nav-mobile-profile"
              onClick={() => { setPage(user ? 'dashboard' : 'login'); setMobileOpen(false); }}
              aria-label={user ? 'Open dashboard' : 'Sign in'}
            >
              {user ? (
                <img
                  src={user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.full_name || user.email || 'U')}&background=0a0a0a&color=fff`}
                  alt=""
                  aria-hidden="true"
                />
              ) : (
                Icons.user
              )}
            </button>
          </div>

          <button
            className="fs-nav-mobile-toggle"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileOpen}
            aria-controls="fs-mobile-menu"
          >
            {mobileOpen ? Icons.x : Icons.menu}
          </button>
        </div>
      </nav>

      {/* Mobile drawer — separate fixed-position panel + backdrop. Sits
          outside <nav> so the slide animation doesn't fight the nav's
          sticky positioning. Always rendered (with a class toggle) so
          the slide-out transition has time to play before unmounting. */}
      <div
        className={`fs-mnav-backdrop${mobileOpen ? ' open' : ''}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />
      <aside
        ref={drawerRef}
        id="fs-mobile-menu"
        inert={!mobileOpen}
        aria-hidden={!mobileOpen}
        className={`fs-mnav${mobileOpen ? ' open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Site menu"
      >
        <button type="button" className="fs-mnav-close" onClick={() => setMobileOpen(false)} aria-label="Close menu">{Icons.x}</button>
        {/* Identity block — signed-in users get a real header; signed-out
            users get a smaller "Sign in" CTA so the menu doesn't feel
            empty up top. */}
        {user ? (
          <div className="fs-mnav-id">
            <img
              className="fs-mnav-avatar"
              src={user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.full_name || user.email || 'U')}&background=0a0a0a&color=fff`}
              alt=""
              aria-hidden="true"
            />
            <div className="fs-mnav-id-text">
              <p className="fs-mnav-name">{user.full_name || user.email}</p>
              <p className="fs-mnav-sub">
                {user.role === 'admin' ? 'Admin' : (user.role === 'dealer' ? 'Verified Dealer' : 'Private Seller')}
              </p>
            </div>
          </div>
        ) : (
          <div className="fs-mnav-anon">
            <p className="fs-mnav-anon-title">FlightSales</p>
            <p className="fs-mnav-anon-sub">Sign in to save aircraft and manage listings.</p>
            <button className="fs-mnav-anon-btn" onClick={go('login')}>Sign in</button>
          </div>
        )}

        {/* Browse section */}
        <div className="fs-mnav-section">
          <p className="fs-mnav-section-label">Browse</p>
          {browseItems.map(item => (
            <button
              key={item.id}
              className={`fs-mnav-item${page === item.id ? ' active' : ''}`}
              onClick={go(item.id)}
            >
              <span className="fs-mnav-item-icon" aria-hidden="true">{item.icon}</span>
              <span className="fs-mnav-item-label">{item.label}</span>
            </button>
          ))}
        </div>

        {/* Account section — signed in only */}
        {user && (
          <div className="fs-mnav-section">
            <p className="fs-mnav-section-label">Account</p>
            <button className="fs-mnav-item" onClick={goDashboard('overview')}>
              <span className="fs-mnav-item-icon" aria-hidden="true">{Icons.home}</span>
              <span className="fs-mnav-item-label">Dashboard</span>
            </button>
            <button className="fs-mnav-item" onClick={goDashboard('saved')}>
              <span className="fs-mnav-item-icon" aria-hidden="true">{Icons.heart}</span>
              <span className="fs-mnav-item-label">Saved aircraft</span>
            </button>
            <button className="fs-mnav-item" onClick={goDashboard('listings')}>
              <span className="fs-mnav-item-icon" aria-hidden="true">{Icons.plane}</span>
              <span className="fs-mnav-item-label">My listings</span>
            </button>
            {user.role === 'admin' && (
              <button className="fs-mnav-item" onClick={go('admin')}>
                <span className="fs-mnav-item-icon" aria-hidden="true">{Icons.shield}</span>
                <span className="fs-mnav-item-label">Admin</span>
              </button>
            )}
            <button className="fs-mnav-item danger" onClick={handleSignOut}>
              <span className="fs-mnav-item-icon" aria-hidden="true">{Icons.logout || Icons.x}</span>
              <span className="fs-mnav-item-label">Sign out</span>
            </button>
          </div>
        )}

        {/* Sticky bottom CTA */}
        <div className="fs-mnav-cta">
          <button className="fs-nav-btn fs-nav-btn-primary" onClick={go('sell')}>
            + List your aircraft
          </button>
        </div>
      </aside>
    </>
  );
};

export default Nav;
