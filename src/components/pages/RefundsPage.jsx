import PageIntro from '../PageIntro';

const RefundsPage = () => (
  <>
    <PageIntro
      eyebrow="Policy"
      title="Refunds & cancellations"
      description="Free launch access · Draft updated 14 December 2026"
    />

    <section className="fs-section">
      <div className="fs-container fs-legal">
        <h2>No payments are currently collected</h2>
        <p>FlightSales does not charge listing fees or dealer subscription fees during free launch access. No card is required and a free listing does not automatically become a paid subscription.</p>

        <h2>Listings</h2>
        <ul>
          <li>You can withdraw or remove your own listing through the available account controls.</li>
          <li>FlightSales may reject, suspend or remove a listing that does not meet marketplace requirements or that raises safety, fraud, legal or data-quality concerns.</li>
          <li>Removing a free listing does not create a monetary credit or refund because no listing fee was charged.</li>
        </ul>

        <h2>Future paid products</h2>
        <p>If FlightSales introduces a paid listing, subscription, boost or add-on, the applicable price, billing period, cancellation terms and any product-specific refund conditions will be shown before purchase. This page and the Terms of Service will be updated before paid functionality is made generally available.</p>

        <h2>Incorrect or unauthorised charges</h2>
        <p>If you see an unexpected charge in our name, contact your bank through its official channel. Please <a href="/contact">tell FlightSales</a> the date, amount and a short description. Leave out full payment details.</p>

        <h2>Australian Consumer Law</h2>
        <p>Nothing in this policy excludes, restricts or modifies a consumer guarantee, right or remedy that cannot lawfully be excluded under the Australian Consumer Law or other applicable law.</p>

        <h2>Questions</h2>
        <p>Use the <a href="/contact">FlightSales contact form</a>.</p>
      </div>
    </section>
  </>
);

export default RefundsPage;
