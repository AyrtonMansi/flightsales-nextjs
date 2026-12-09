'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icons } from './Icons';

// Site-wide breadcrumb strip for top-level pages. Detail pages (a listing, a
// dealer, an article, a make/model landing page) render their own trail via
// <Trail> because theirs depends on data.
const TRAILS = {
  '/buy': 'Aircraft for sale',
  '/sell': 'Sell your aircraft',
  '/dealers': 'Dealers',
  '/news': 'News',
  '/about': 'About',
  '/contact': 'Contact',
  '/pricing': 'Pricing',
  '/partners': 'Aviation services',
  '/refunds': 'Refunds & cancellations',
  '/terms': 'Terms of Service',
  '/privacy': 'Privacy Policy',
  '/dashboard': 'Dashboard',
  '/admin': 'Admin',
};

export function Trail({ items }) {
  if (!items?.length) return null;
  return (
    <div className="fs-container fs-crumbs-wrap">
      <nav aria-label="Breadcrumb" className="fs-crumbs">
        <ol>
          {items.map((item, i) => {
            const last = i === items.length - 1;
            return (
              <li key={`${item.href || ''}${item.label}`}>
                {i > 0 && <span className="fs-crumbs-sep" aria-hidden="true">{Icons.chevronRight}</span>}
                {last || !item.href
                  ? <span aria-current={last ? 'page' : undefined}>{item.label}</span>
                  : <Link href={item.href}>{item.label}</Link>}
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}

export default function Breadcrumbs() {
  const pathname = (usePathname() || '/').replace(/\/+$/, '') || '/';
  const label = TRAILS[pathname];
  if (!label) return null;
  return <Trail items={[{ href: '/', label: 'Home' }, { label }]} />;
}
