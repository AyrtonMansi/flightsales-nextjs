import Link from 'next/link';

export const metadata = {
  title: 'Page not found',
  robots: { index: false, follow: false },
};

export default function NotFoundPage() {
  return (
    <section className="fs-system-state fs-not-found">
      <p className="fs-not-found-code">404</p>
      <h1>Page not found</h1>
      <p>The page you are looking for does not exist, has moved, or the listing has been removed.</p>
      <div className="fs-not-found-actions">
        <Link href="/buy" className="fs-btn fs-btn-primary">Browse aircraft</Link>
        <Link href="/" className="fs-btn fs-btn-secondary">Return home</Link>
      </div>
    </section>
  );
}
