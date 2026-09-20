'use client';
import Link from 'next/link';
import PageIntro from '../PageIntro';
import SupportPanel from '../SupportPanel';
import { Icons } from '../Icons';
const principles = [
  [
    'Aircraft come first',
    'Search the details that matter: airframe time, equipment, performance, location and price.',
    Icons.plane,
  ],
  [
    'A direct connection',
    'Enquire about an aircraft and connect with the private seller or aviation business behind the listing.',
    Icons.mail,
  ],
  [
    'A more useful shortlist',
    'Save aircraft to your account and return to the listings you want to explore further.',
    Icons.heart,
  ],
  [
    'Clear business identity',
    'Business profiles can display verification badges. Those checks relate to the business, not the condition of its aircraft.',
    Icons.shield,
  ],
];
export default function AboutPage() {
  return (
    <>
      <PageIntro
        eyebrow="About FlightSales"
        title="Built around your next chapter in aviation."
        description="An Australian marketplace bringing aircraft, owners and aviation businesses together. More useful details. Clearer conversations. Room to explore."
      />
      <section className="fs-section">
        <div className="fs-container">
          <div className="fs-editorial-split">
            <div>
              <p className="fs-eyebrow">A considered marketplace</p>
              <h2>Good decisions start with better information.</h2>
            </div>
            <div>
              <p>
                Whether you are buying your first aircraft, changing the way you fly or selling a
                fleet, the details deserve your attention.
              </p>
              <p>
                FlightSales brings structured listings, aircraft-specific search and direct
                enquiries into one place. We are growing the marketplace with private sellers and
                aviation businesses across Australia.
              </p>
              <Link href="/sell" className="fs-text-link">
                Be part of the marketplace {Icons.arrowRight}
              </Link>
            </div>
          </div>
          <div className="fs-benefit-grid">
            {principles.map(([title, text, icon], i) => (
              <article className="fs-benefit-card" key={title}>
                <div className="fs-benefit-top">
                  <span className="fs-icon-tile">{icon}</span>
                  <span>0{i + 1}</span>
                </div>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
          <SupportPanel />
        </div>
      </section>
    </>
  );
}
