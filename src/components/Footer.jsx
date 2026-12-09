import Link from 'next/link';
import { AIRCRAFT_TYPES, STATE_NAMES, typePath, statePath, makePath, allMakes } from '../lib/landing';

// Site footer. Doubles as the crawlable link hub into the search landing
// pages (by type, by state, by manufacturer).

const TYPE_LINKS = AIRCRAFT_TYPES.slice(0, 8).map((t) => [t.label, typePath(t.slug)]);
const STATE_LINKS = Object.entries(STATE_NAMES).map(([code, name]) => [name, statePath(code)]);
const MAKE_LINKS = allMakes().slice(0, 8).map((m) => [m.name, makePath(m.slug)]);

const COLUMNS = [
  ['Aircraft by type', [...TYPE_LINKS, ['All aircraft', '/buy']]],
  ['Aircraft by state', STATE_LINKS],
  ['Popular makes', MAKE_LINKS],
  ['Marketplace', [
    ['Sell your aircraft', '/sell'],
    ['Find a dealer', '/dealers'],
    ['Pricing', '/pricing'],
    ['Aviation services', '/partners'],
    ['Aviation news', '/news'],
    ['My account', '/dashboard'],
  ]],
  ['Company', [
    ['About us', '/about'],
    ['Contact', '/contact'],
    ['Terms of Service', '/terms'],
    ['Privacy Policy', '/privacy'],
    ['Refunds & cancellations', '/refunds'],
  ]],
];

export default function Footer() {
  return (
    <footer className="fs-footer">
      <div className="fs-container">
        <div className="fs-footer-top-row">
          <div className="fs-footer-about">
            <Link href="/" className="fs-footer-brand">FlightSales<span>.com.au</span></Link>
            <p className="fs-footer-desc">Australia&apos;s aircraft marketplace. Dealer and private listings across general aviation, helicopters, turboprops and jets.</p>
          </div>
          <Link href="/sell" className="fs-footer-cta">List your aircraft</Link>
        </div>
        <nav className="fs-footer-columns" aria-label="Footer">
          {COLUMNS.map(([heading, links]) => (
            <div key={heading}>
              <h2 className="fs-footer-heading">{heading}</h2>
              <ul>
                {links.map(([label, href]) => (
                  <li key={href}><Link href={href} className="fs-footer-link">{label}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="fs-footer-bottom">
          <span>
            &copy; {new Date().getFullYear()} FlightSales Pty Ltd. All rights reserved.
            {process.env.NEXT_PUBLIC_FS_ABN ? <> · ABN {process.env.NEXT_PUBLIC_FS_ABN}</> : null}
          </span>
          <a href="#main-content" className="fs-footer-top">Back to top ↑</a>
        </div>
      </div>
    </footer>
  );
}
