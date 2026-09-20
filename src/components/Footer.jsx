'use client';
import Link from 'next/link';

const Footer = () => (
  <footer className="fs-footer">
    <div className="fs-container">
      <div className="fs-footer-grid">
        <div>
          <Link href="/" className="fs-footer-brand">FlightSales<span>.com.au</span></Link>
          <p className="fs-footer-desc">Australia's aircraft marketplace. Browse dealer and private listings across general aviation, helicopters, turboprops and more.</p>
        </div>
        <div>
          <div className="fs-footer-heading">Browse</div>
          {[
            ["Single Engine", "Single Engine Piston"],
            ["Multi Engine", "Multi Engine Piston"],
            ["Turboprop", "Turboprop"],
            ["Jets", "Light Jet"],
            ["Helicopter", "Helicopter"],
            ["LSA / Ultralight", "LSA"],
            ["All Aircraft", null],
          ].map(([label, cat]) => (
            <Link
              key={label}
              href={cat ? `/buy?cat=${encodeURIComponent(cat)}` : "/buy"}
              className="fs-footer-link"
            >
              {label}
            </Link>
          ))}
        </div>
        <div>
          <div className="fs-footer-heading">Services</div>
          <Link href="/sell" className="fs-footer-link">Sell Your Aircraft</Link>
          <Link href="/dealers" className="fs-footer-link">Find a dealer</Link>
          <Link href="/pricing" className="fs-footer-link">Pricing & launch access</Link>
          <Link href="/partners" className="fs-footer-link">Aviation services</Link>
          <Link href="/dashboard" className="fs-footer-link">Manage your aircraft</Link>
        </div>
        <div>
          <div className="fs-footer-heading">Company</div>
          <Link href="/about" className="fs-footer-link">About Us</Link>
          <Link href="/contact" className="fs-footer-link">Contact</Link>
          <Link href="/news" className="fs-footer-link">News</Link>
          <Link href="/terms" className="fs-footer-link">Terms of Service</Link>
          <Link href="/privacy" className="fs-footer-link">Privacy Policy</Link>
          <Link href="/refunds" className="fs-footer-link">Refunds & Cancellations</Link>
        </div>
      </div>
      <div className="fs-footer-bottom">
        <span>
          &copy; 2026 FlightSales Pty Ltd. All rights reserved.
          {process.env.NEXT_PUBLIC_FS_ABN ? <> · ABN {process.env.NEXT_PUBLIC_FS_ABN}</> : null}
        </span>
        <a href="#main-content" className="fs-footer-top">Back to top ↑</a>
      </div>
    </div>
  </footer>
);

export default Footer;