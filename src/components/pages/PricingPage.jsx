import Link from 'next/link';
import PageIntro from '../PageIntro';

const PLANS = [
  ['Private sellers', 'Free', 'Submit aircraft listings for review, receive buyer enquiries and manage your listings from your account.'],
  ['Aviation businesses', 'Free launch access', 'Business accounts can verify their ABN, publish approved inventory and use the currently available dealer tools without a subscription charge.'],
];

const INCLUDED = [
  ['Marketplace listing', 'Structured aircraft details, photos and seller contact workflow.'],
  ['Search & filters', 'Aircraft-specific discovery across category, make, model, price, performance and equipment.'],
  ['Business verification', 'ABN verification for business accounts where the verification service is available.'],
  ['Enquiry management', 'Buyer enquiries routed through FlightSales with account and anti-abuse controls.'],
];

export default function PricingPage() {
  return (
    <>
      <PageIntro
        eyebrow="Pricing"
        title="Free during launch access."
        description="FlightSales is not currently charging listing fees or dealer subscriptions. Create an account, submit an aircraft for review and manage enquiries without entering payment details."
      />

      <section className="fs-section">
        <div className="fs-container fs-pricing">
          <div className="fs-pricing-plans">
            {PLANS.map(([audience, price, body]) => (
              <div key={audience} className="fs-pricing-plan">
                <p className="fs-pricing-plan-audience">{audience}</p>
                <p className="fs-pricing-plan-price">{price}</p>
                <p className="fs-pricing-plan-body">{body}</p>
              </div>
            ))}
          </div>

          <div className="fs-action-row fs-pricing-actions">
            <Link href="/sell" className="fs-btn fs-btn-primary">Start your listing →</Link>
            <Link href="/contact" className="fs-btn fs-btn-secondary">Discuss a business account</Link>
          </div>

          <div className="fs-pricing-note">
            <h2>Before paid products launch</h2>
            <p>
              Any future paid listing, subscription, boost or add-on will be presented with its price and material terms before purchase. FlightSales will not retrospectively charge for listings created while launch access is free.
            </p>
          </div>

          <h2 className="fs-pricing-heading">What is included now</h2>
          <p className="fs-pricing-sub">Current product capability, not future-plan promises.</p>
          <div className="fs-pricing-included">
            {INCLUDED.map(([title, body]) => (
              <div key={title}>
                <h3>{title}</h3>
                <p>{body}</p>
              </div>
            ))}
          </div>

          <p className="fs-pricing-footnote">
            All references to pricing on FlightSales should be read together with the <Link href="/terms">Terms of Service</Link>. Current launch access requires no payment method.
          </p>
        </div>
      </section>
    </>
  );
}
