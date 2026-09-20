import Link from 'next/link';
import { Icons } from './Icons';
export default function SupportPanel({
  title = 'A clearer path to your next aircraft.',
  description = 'Explore the marketplace, speak with sellers and keep your favourites in one place.',
}) {
  return (
    <section className="fs-support-panel">
      <div>
        <span className="fs-eyebrow">Your next step</span>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      <div className="fs-action-row">
        <Link className="fs-btn fs-btn-primary" href="/buy">
          Explore aircraft {Icons.arrowRight}
        </Link>
        <Link className="fs-btn fs-btn-secondary" href="/contact">
          Talk to the team
        </Link>
      </div>
    </section>
  );
}
