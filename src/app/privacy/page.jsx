export const metadata = {
  title: 'Privacy Policy',
  description: 'How FlightSales collects, uses and protects personal information.',
  alternates: { canonical: '/privacy' },
};

export default function PrivacyPage() {
  return (
    <article className="fs-legal-document"><div className="fs-container" style={{ maxWidth: 800, margin: '48px auto', padding: '0 24px' }}>
      <h1 style={{ fontSize: '32px', fontWeight: 800, marginBottom: '24px' }}>Privacy Policy</h1>
      <p style={{ color: 'var(--fs-gray-500)', marginBottom: '32px' }}>Draft updated 14 December 2026</p>

      <div style={{ lineHeight: 1.7, color: 'var(--fs-gray-700)' }}>
        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>1. Introduction</h2>
        <p style={{ marginBottom: '16px' }}>
          This notice explains how FlightSales uses personal information when you register, list an aircraft, contact a seller or ask for help.
        </p>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>2. Information we collect</h2>
        <p style={{ marginBottom: '16px' }}>Depending on how you use FlightSales, we may handle the following information.</p>
        <ul style={{ marginLeft: '24px', marginBottom: '16px' }}>
          <li>Name and contact details such as email and phone number</li>
          <li>Account and authentication information</li>
          <li>Aircraft listing information and images you submit</li>
          <li>Enquiries and communications submitted through the marketplace</li>
          <li>Usage, security and analytics information generated when you use the service</li>
          <li>
            For business accounts, your Australian Business Number (ABN) and public business details returned by the Australian Business Register lookup used by the service, such as entity name, ABN status, GST status, state and postcode.
          </li>
          <li>
            Approximate country derived at request time from hosting-platform geolocation data to improve location ordering. The application does not intentionally persist this value as a user-profile field.
          </li>
        </ul>
        <p style={{ marginBottom: '16px' }}>
          We do not ask for a card to list an aircraft during free launch access. Please keep private records and payment details out of listings and messages.
        </p>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>3. How we collect information</h2>
        <p style={{ marginBottom: '16px' }}>
          We collect information you provide when creating an account, submitting or managing a listing, making an enquiry, contacting us, or completing a business-verification step. We also receive technical information when the service is used.
        </p>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>4. Why we use information</h2>
        <ul style={{ marginLeft: '24px', marginBottom: '16px' }}>
          <li>Operate, secure and support the marketplace</li>
          <li>Manage aircraft listings and publish approved, current listings when the marketplace opens</li>
          <li>Facilitate enquiries between prospective buyers and sellers</li>
          <li>Perform business-account verification where that feature is used</li>
          <li>Prevent abuse, investigate reports and administer accounts</li>
          <li>Measure and improve service performance and user experience</li>
          <li>Meet applicable legal obligations</li>
        </ul>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>5. Disclosure</h2>
        <p style={{ marginBottom: '16px' }}>
          We may disclose information to the seller or dealer you contact, technology providers used to operate FlightSales, professional advisers, and regulators or law-enforcement bodies where disclosure is authorised or required by law. When you send a seller enquiry, the seller or relevant dealer can see your name, email address, message and any phone number you provide. Replying directly can reveal your email address to the other party.
        </p>
        <p style={{ marginBottom: '16px' }}>
          General contact requests, dealer introduction requests and reports go to FlightSales. A separate request is needed to share your details with a named service provider. We record your permission and the time of that request. Contacting us or a seller does not sign you up for marketing.
        </p>
        <p style={{ marginBottom: '16px' }}>
          Approved public listings may show aircraft images, registration, location, asking price, description and published dealer information. Other people may save copies and search engines may index public pages. Removing a listing may leave copies elsewhere.
        </p>
        <p style={{ marginBottom: '16px' }}>
          Technology providers may process information outside Australia. You can <a href="/contact">ask us about the providers used for your information</a>.
        </p>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>6. Security and retention</h2>
        <p style={{ marginBottom: '16px' }}>
          We take reasonable technical and organisational steps to protect personal information from misuse, loss and unauthorised access. We retain information only for as long as reasonably required for the purposes above, dispute and security handling, and applicable record-keeping obligations. Retention periods may differ by record type.
        </p>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>7. Access and correction</h2>
        <p style={{ marginBottom: '16px' }}>
          To ask for access, a correction or removal, select Privacy Request on the <a href="/contact">contact form</a>. We may need to verify your identity before acting on a request.
        </p>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>8. Cookies, local storage and analytics</h2>
        <p style={{ marginBottom: '16px' }}>
          FlightSales uses browser storage and authentication technologies required to operate account and site-access features. Where analytics is enabled, the site may also send usage events to the configured analytics provider. Browser controls can restrict some storage, but doing so may prevent account or protected-site features from working correctly.
        </p>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>9. Complaints</h2>
        <p style={{ marginBottom: '16px' }}>
          Select Complaint on the <a href="/contact">contact form</a> and describe what happened and the outcome you want. If an applicable privacy complaint is not resolved to your satisfaction, you may be entitled to contact the Office of the Australian Information Commissioner.
        </p>

        <h2 style={{ fontSize: '20px', fontWeight: 700, marginTop: '32px', marginBottom: '16px' }}>10. Contact</h2>
        <p>
          <a href="/contact">Contact FlightSales</a> about this policy. Please leave out passwords, sign-in codes and identification documents.
        </p>
      </div>
    </div></article>
  );
}