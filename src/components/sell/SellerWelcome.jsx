import Link from 'next/link';
import PageIntro from '../PageIntro';
import { Icons } from '../Icons';
export default function SellerWelcome() {
  return (
    <>
      <PageIntro
        eyebrow="Sell with FlightSales"
        title="Your aircraft. Its next chapter."
        description="Give buyers the details they need. Create your listing, add your photos and manage enquiries from one account."
      />
      <section className="fs-section">
        <div className="fs-container fs-seller-welcome">
          <div>
            <p className="fs-eyebrow">From hangar to marketplace</p>
            <h2>Make a great first impression.</h2>
            <div className="fs-seller-steps">
              {[
                [
                  'Create your account',
                  'Choose a private or business account. Aviation businesses complete an ABN verification step.',
                ],
                [
                  'Tell the aircraft’s story',
                  'Add specifications, maintenance details, your asking price and clear photographs.',
                ],
                [
                  'Connect with buyers',
                  'Submit your listing for review, then manage enquiries and listing updates in your dashboard.',
                ],
              ].map(([title, text], i) => (
                <div key={title}>
                  <span>{i + 1}</span>
                  <div>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <aside className="fs-seller-start">
            <span className="fs-pill">Free during launch</span>
            <h2>Ready for take-off?</h2>
            <p>No listing fee during launch. No payment details required.</p>
            <Link href="/login?mode=register&next=%2Fsell" className="fs-btn fs-btn-primary">
              Create your account {Icons.arrowRight}
            </Link>
            <Link href="/login?next=%2Fsell" className="fs-btn fs-btn-secondary">
              Sign in to list your aircraft
            </Link>
            <div className="fs-seller-checklist">
              <h3>Useful to have ready</h3>
              <ul>
                <li>Aircraft registration and specifications</li>
                <li>Airframe and engine hours</li>
                <li>Maintenance history and equipment</li>
                <li>Exterior, interior and panel photos</li>
              </ul>
            </div>
            <Link href="/pricing" className="fs-text-link">
              View launch pricing →
            </Link>
          </aside>
        </div>
      </section>
    </>
  );
}
