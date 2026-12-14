import Link from 'next/link';

// Thin strip directly below the main nav on mobile. Keeps the primary
// seller action one tap away without opening the menu. Hidden at ≥768px,
// where the header already carries a "List Aircraft" button.
export default function MobileSubBar() {
  return (
    <div className="fs-mobile-subbar" aria-label="Quick actions">
      <Link className="fs-mobile-subbar-link" href="/sell">Sell aircraft →</Link>
    </div>
  );
}
