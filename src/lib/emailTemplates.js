// All transactional email templates as pure functions returning
// { subject, html, text }. Plain-text versions are required for spam-
// score reasons and for clients that strip HTML.
//
// Visual treatment is intentionally restrained: a single ink-black
// header bar, body in system fonts at 14px, one CTA button. No fancy
// layouts — they break in Outlook and add nothing for transactional
// content. Substack / Stripe Receipt / Linear use this same pattern.

const SITE = 'https://flightsales.com.au';
const BRAND = 'FlightSales';

// `preheader` is escaped here rather than at each call site: most preheaders
// interpolate user-controlled values (buyer name, aircraft title, saved-search
// name, partner name) and every one of them was previously injected raw into
// the markup below. Escaping centrally means existing and future templates are
// safe by construction. `body` is NOT escaped — it is markup the templates
// assemble deliberately, and each one escapes its own interpolated values.
function shell({ preheader, body }) {
  preheader = escape(preheader);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${BRAND}</title></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0a0a0a;">
<div style="display:none;max-height:0;overflow:hidden;">${preheader || ''}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f8fafc;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;border-radius:8px;overflow:hidden;max-width:560px;width:100%;">
<tr><td style="background:#0a0a0a;color:#fff;padding:18px 24px;font-size:18px;font-weight:700;letter-spacing:-0.02em;">${BRAND}</td></tr>
<tr><td style="padding:32px 24px 24px;font-size:14px;line-height:1.55;color:#0a0a0a;">${body}</td></tr>
<tr><td style="padding:16px 24px 28px;font-size:12px;color:#71717a;border-top:1px solid #e4e4e7;">
${BRAND} · Australia's marketplace for aircraft · <a href="${SITE}" style="color:#71717a;">flightsales.com.au</a><br>
This is an automated message. If you didn't expect it, please ignore.
</td></tr>
</table></td></tr></table></body></html>`;
}

// Both arguments are escaped. Callers build hrefs like
// `${SITE}/listings/${v.aircraftId}` and `${SITE}/buy?${v.queryString}`, where
// the trailing segment comes from request data — unescaped, a value containing
// a double quote breaks out of the href attribute and lets an attacker plant
// their own link inside a genuinely DKIM-signed FlightSales email. Escaping
// the quote makes breakout impossible; the hardcoded `${SITE}` prefix on every
// call site already rules out javascript:/data: schemes.
function btn(href, label) {
  return `<a href="${escape(href)}" style="display:inline-block;background:#0a0a0a;color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:600;font-size:14px;">${escape(label)}</a>`;
}

// The reference is the seller's existing reservation ID. Keep all aircraft
// details and the reviewer's note inside the authenticated account.
function launchNotice(reference, subject, message, published = false) {
  const url = SITE + (published ? '/dashboard' : '/list.html');
  const label = published ? 'Manage my aircraft' : 'Manage my listings';
  const firstVisit = 'Used an email link to list? Set a marketplace password with the same email address to access your existing aircraft.';
  const setupUrl = SITE + '/login?reset=1';
  return {
    subject,
    html: shell({
      preheader: message,
      body: `<h2>${escape(subject)}</h2><p>${escape(message)}</p>
        <p>Listing reference <strong>${escape(reference)}</strong></p>
        ${btn(url, label)}
        ${published ? `<p>${escape(firstVisit)} <a href="${escape(setupUrl)}">Set my password</a></p>` : ''}
        <p>For help, reply to this email and include your listing reference.</p>`,
    }),
    text: `${message}\n\nListing reference ${reference || ''}\n${label} at ${url}${published ? `\n\n${firstVisit}\n${setupUrl}` : ''}\n\nFor help, reply to this email and include your listing reference.`,
  };
}

const TEMPLATES = {
  'launch.business_approved': v => launchNotice(v.reference, 'FlightSales approved your dealer profile',
    'Your approved aircraft will show your dealership and verified dealer badge when published. Each listing still needs its own review and your confirmation. Your free listing remains free.'),
  'launch.business_rejected': v => launchNotice(v.reference, 'An update on your FlightSales dealer profile',
    'We couldn’t approve the public dealer badge. Reviewer feedback — ' + v.reason +
    ' Your aircraft listing is reviewed separately and remains free. Reply if you need help with the business details.'),
  'launch.submitted': v => launchNotice(v.reference, 'Your free FlightSales listing is secured',
    'We received your aircraft details and photos for review. Your listing is private. There’s no listing fee and no card is needed. Sign in to check its status, make changes or withdraw it.'),
  'launch.approved': v => launchNotice(v.reference, 'FlightSales approved your aircraft listing',
    'Your listing has passed review. Sign in, open Manage my listings and choose Confirm availability if the aircraft is still for sale and you authorise publication. We need your confirmation in the 48 hours before launch. If the marketplace is already open, confirming can publish your listing immediately.'),
  'launch.rejected': v => launchNotice(v.reference, 'Your FlightSales listing needs changes',
    'We couldn’t approve your listing as submitted. It remains private. Sign in and open Manage my listings to see the reviewer’s note, edit your listing and submit it for review again. Your free listing is still available.'),
  'launch.reconfirm': v => launchNotice(v.reference, 'Please confirm your aircraft is still available',
    'We’re checking availability before launch. Sign in and open Manage my listings. Check the details. If the aircraft is still for sale and you authorise publication, choose Confirm availability or Reconfirm availability in the 48 hours before launch. Otherwise, choose Mark sold or Withdraw.'),
  'launch.transferred': v => launchNotice(v.reference, 'Your FlightSales aircraft listing is live',
    'We published your free listing. Open your dashboard to manage it and check buyer enquiries. Please mark the aircraft as sold or withdraw it if it’s no longer available.', true),

  // 1. Buyer enquiry submitted → seller is notified
  'enquiry.seller': (v) => ({
    subject: `New enquiry on ${v.aircraftTitle || 'your listing'}`,
    html: shell({
      preheader: `${v.buyerName} has enquired about your aircraft.`,
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;letter-spacing:-0.01em;">You've got an enquiry</h2>
        <p style="margin:0 0 16px;"><strong>${escape(v.buyerName)}</strong> is interested in <strong>${escape(v.aircraftTitle)}</strong>.</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#f8fafc;border-radius:6px;padding:0;margin:0 0 20px;">
          <tr><td style="padding:14px 18px;font-size:13px;">
            <strong>Email:</strong> <a href="mailto:${escape(v.buyerEmail)}" style="color:#0a0a0a;">${escape(v.buyerEmail)}</a><br>
            ${v.buyerPhone ? `<strong>Phone:</strong> ${escape(v.buyerPhone)}<br>` : ''}
            <strong>Message:</strong><br>${escape(v.message).replace(/\n/g, '<br>')}
          </td></tr>
        </table>
        <p style="margin:0 0 20px;">${btn(`${SITE}/dashboard`, 'View in dashboard')}</p>
        <p style="margin:0;color:#71717a;font-size:13px;">Replying shares your email address with the buyer. ${v.buyerVerified ? "" : "The buyer supplied this address as a guest. We have not verified it."}</p>
      `,
    }),
    text: `New enquiry on ${v.aircraftTitle}\n\n${v.buyerName} (${v.buyerEmail}) wrote:\n\n${v.message}\n\nReplying shares your email address with the buyer. ${v.buyerVerified ? "" : "The guest email address is unverified."}\n\nView ${SITE}/dashboard`,
  }),

  // A verified buyer receives this only after the seller inbox write.
  'enquiry.buyer': (v) => ({
    subject: 'Your aircraft enquiry is in the seller’s inbox',
    html: shell({
      preheader: `Your enquiry about ${v.aircraftTitle} has been recorded.`,
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">Enquiry recorded</h2>
        <p style="margin:0 0 14px;">Your enquiry about <strong>${escape(v.aircraftTitle)}</strong> is in the seller’s FlightSales inbox. The seller can use the contact details you provided to reply directly.</p>
        <p style="margin:0 0 20px;">${btn(`${SITE}/listings/${v.aircraftId || ''}`, 'View listing')}</p>
      `,
    }),
    text: `Your enquiry about ${v.aircraftTitle} is in the seller’s FlightSales inbox. The seller can reply directly using the contact details you provided.\n\n${SITE}/listings/${v.aircraftId || ''}`,
  }),

  'report.admin': (v) => ({
    subject: 'New listing report for review',
    html: shell({
      preheader: 'A listing report is ready for review.',
      body: `<h2>Listing report</h2><p>Report reference ${escape(v.id)}</p>${btn(SITE+'/admin', 'Review reports')}`,
    }),
    text: `Review listing report ${v.id} in the admin queue. ${SITE}/admin`,
  }),

  // Contact details and message content stay in the restricted queue.
  'lead.admin': (v) => ({
    subject: 'New FlightSales contact request',
    html: shell({
      preheader: 'A new message is ready for review.',
      body: `<h2>Contact request</h2><p>Open Lead management and search for reference ${escape(v.id)}.</p>${btn(SITE+'/admin', 'Open admin')}`,
    }),
    text: `Open Lead management at ${SITE}/admin and search for reference ${v.id}.`,
  }),

  'lead.user': (v) => ({
    subject: 'FlightSales received your message',
    html: shell({
      preheader: 'We recorded your message.',
      body: `<p>Thank you for contacting FlightSales. We recorded your message for review.</p><p>Reference ${escape(v.id)}</p>`,
    }),
    text: `Thank you for contacting FlightSales. We recorded your message for review. Reference ${v.id}`,
  }),

  // 5. Listing approved → seller
  'listing.renewal': v => ({
    subject:'Renew your listing — '+v.aircraftTitle,
    html:shell({preheader:'Your listing expires soon.',body:'<p>'+escape(v.aircraftTitle)+' expires on '+escape(v.date)+'. In your dashboard, open your aircraft and choose “Renew for 60 days” from the status menu before expiry.</p>'+btn(SITE+'/dashboard','Open dashboard')}),
    text:v.aircraftTitle+' expires on '+v.date+'. Choose “Renew for 60 days” in the listing status menu before expiry. '+SITE+'/dashboard',
  }),
  'listing.expired': v => ({
    subject:'Your listing has expired — '+v.aircraftTitle,
    html:shell({preheader:'Your aircraft is now archived.',body:'<p>'+escape(v.aircraftTitle)+' was archived on '+escape(v.date)+'. To list again, check the details and choose “Resubmit for review” from its status menu. Publication requires approval.</p>'+btn(SITE+'/dashboard','Open dashboard')}),
    text:v.aircraftTitle+' expired on '+v.date+'. Choose “Resubmit for review” from its status menu. Publication requires approval. '+SITE+'/dashboard',
  }),

  'listing.approved': (v) => ({
    subject: `Listing approved — ${v.aircraftTitle}`,
    html: shell({
      preheader: 'Your listing has passed review.',
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">Listing approved</h2>
        <p style="margin:0 0 14px;">We approved <strong>${escape(v.aircraftTitle)}</strong>. Publication requires an open marketplace and a current, authorised listing.</p>
        <p>Check the listing status in your dashboard. Please update it if the aircraft sells or becomes unavailable.</p>
        ${btn(SITE+'/dashboard', 'Manage listing')}
      `,
    }),
    text: `We approved "${v.aircraftTitle}". Publication requires an open marketplace and a current, authorised listing. Check the status or update your listing at ${SITE}/dashboard`,
  }),

  // 6. Listing rejected → seller (with reason)
  'listing.rejected': (v) => ({
    subject: `Action required on your listing — ${v.aircraftTitle}`,
    html: shell({
      preheader: 'Your listing needs some changes before it can go live.',
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">Your listing needs changes</h2>
        <p style="margin:0 0 14px;">An admin reviewed <strong>${escape(v.aircraftTitle)}</strong> and asked for the following before it can go live:</p>
        <div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:14px 18px;border-radius:6px;font-size:13px;margin:0 0 20px;">${escape(v.reason || 'No reason provided.').replace(/\n/g, '<br>')}</div>
        <p style="margin:0 0 16px;">${btn(`${SITE}/dashboard`, 'Edit listing')}</p>
        <p style="margin:0;color:#71717a;font-size:13px;">After making changes, resubmit your listing for review.</p>
      `,
    }),
    text: `Your listing "${v.aircraftTitle}" needs changes before it can go live.\n\nReason: ${v.reason || 'No reason provided.'}\n\nEdit: ${SITE}/dashboard`,
  }),

  // 7. Dealer application approved
  'dealer_app.approved': (v) => ({
    subject: 'Your dealer application is approved',
    html: shell({
      preheader: 'Welcome to FlightSales as a verified dealer.',
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">You're a verified dealer</h2>
        <p style="margin:0 0 14px;">Your application for <strong>${escape(v.businessName || 'your business')}</strong> has been approved. Your listings will now show the verified dealer badge.</p>
        <p style="margin:0 0 20px;">${btn(`${SITE}/dashboard`, 'Open dashboard')}</p>
      `,
    }),
    text: `Your dealer application for "${v.businessName}" is approved. Open dashboard: ${SITE}/dashboard`,
  }),

  // 8. Dealer application rejected (with reason)
  'dealer_app.rejected': (v) => ({
    subject: 'Update on your dealer application',
    html: shell({
      preheader: 'Your dealer application needs more information.',
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">Your dealer application</h2>
        <p style="margin:0 0 14px;">We weren't able to approve your dealer application as submitted. The reviewer's note:</p>
        <div style="background:#f8fafc;color:#0a0a0a;padding:14px 18px;border-radius:6px;font-size:13px;margin:0 0 20px;">${escape(v.reason || 'No reason provided.').replace(/\n/g, '<br>')}</div>
        <p style="margin:0;color:#71717a;font-size:13px;">You can resubmit with updated details from your dashboard at any time.</p>
      `,
    }),
    text: `Your dealer application wasn't approved.\nReason: ${v.reason || 'No reason provided.'}\nYou can resubmit anytime from ${SITE}/dashboard.`,
  }),

  // 9. Welcome email after signup
  'auth.welcome': (v) => ({
    subject: 'Welcome to FlightSales',
    html: shell({
      preheader: "Australia's marketplace for aircraft.",
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">Welcome${v.firstName ? `, ${escape(v.firstName)}` : ''}.</h2>
        <p style="margin:0 0 14px;">You can manage your account and check the status of your listings from your dashboard.</p>
        <p style="margin:0 0 20px;">${btn(`${SITE}/dashboard`, 'Open dashboard')}</p>
      `,
    }),
    text: `Welcome to FlightSales. Manage your account at ${SITE}/dashboard`,
  }),

  // 10. Account suspended
  'user.suspended': (v) => ({
    subject: 'Your FlightSales account has been suspended',
    html: shell({
      preheader: 'Action taken on your account.',
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">Account suspended</h2>
        <p style="margin:0 0 14px;">An admin has suspended your account. Reason given:</p>
        <div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:14px 18px;border-radius:6px;font-size:13px;margin:0 0 20px;">${escape(v.reason || 'No reason provided.').replace(/\n/g, '<br>')}</div>
        <p style="margin:0;color:#71717a;font-size:13px;">If you think this is an error, use the <a href="${SITE}/contact">FlightSales contact form</a>.</p>
      `,
    }),
    text: `Your FlightSales account has been suspended.\nReason: ${v.reason || 'No reason provided.'}\nContact FlightSales at ${SITE}/contact.`,
  }),

  // Optional digests require separately recorded permission.
  'search.digest': (v) => ({
    subject: `${v.matchCount} new aircraft ${v.matchCount === 1 ? 'matches' : 'match'} your saved search`,
    html: shell({
      preheader: `New listings matching "${v.searchName}".`,
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">New matches for ${escape(v.searchName)}</h2>
        <p style="margin:0 0 14px;">We found <strong>${escape(v.matchCount)} new aircraft</strong> for your saved search.</p>
        <p style="margin:0 0 20px;">${btn(`${SITE}/buy${v.queryString ? `?${v.queryString}` : ''}`, 'View matches')}</p>
        <p>Reply “unsubscribe” to stop FlightSales saved search emails.</p>
      `,
    }),
    text: `We found ${v.matchCount} new aircraft for your saved search "${v.searchName}". View matches at ${SITE}/buy` +
      (v.queryString ? '?'+v.queryString : '') + '\n\nReply “unsubscribe” to stop FlightSales saved search emails.',
  }),

  // Lead delivery — sent to the partner's lead_email when method='email'.
  // Plain, scannable: who the user is + what listing they were looking
  // at + how to reach them. Reply-to is the buyer so the partner can
  // respond directly without going through us.
  'affiliate.lead': (v) => ({
    subject: 'New service enquiry from FlightSales',
    html: shell({
      preheader: `${v.userName} is enquiring about ${v.partnerType || 'a service'}.`,
      body: `
        <h2 style="font-size:18px;margin:0 0 12px;">New lead from FlightSales</h2>
        <p style="margin:0 0 14px;">
          A buyer has requested ${escape(v.partnerType || 'a service')} from your business via FlightSales.com.au.
        </p>
        <table style="width:100%;border-collapse:collapse;margin:0 0 20px;">
          <tr><td style="padding:8px 0;color:#71717a;width:120px;">Name</td><td style="padding:8px 0;font-weight:600;">${escape(v.userName)}</td></tr>
          <tr><td style="padding:8px 0;color:#71717a;">Email</td><td style="padding:8px 0;"><a href="mailto:${escape(v.userEmail)}" style="color:#0a0a0a;">${escape(v.userEmail)}</a></td></tr>
          ${v.userPhone ? `<tr><td style="padding:8px 0;color:#71717a;">Phone</td><td style="padding:8px 0;">${escape(v.userPhone)}</td></tr>` : ''}
          ${v.listingTitle ? `<tr><td style="padding:8px 0;color:#71717a;">Aircraft</td><td style="padding:8px 0;">${escape(v.listingTitle)}${v.listingPrice ? ` — $${Number(v.listingPrice).toLocaleString()}` : ''}</td></tr>` : ''}
          ${v.listingUrl ? `<tr><td style="padding:8px 0;color:#71717a;">Listing</td><td style="padding:8px 0;"><a href="${escape(v.listingUrl)}" style="color:#0a0a0a;">View on FlightSales</a></td></tr>` : ''}
        </table>
        ${v.message ? `
          <p style="margin:0 0 8px;color:#71717a;font-size:13px;">Message from buyer:</p>
          <p style="margin:0 0 20px;padding:12px;background:#f6f6f7;border-radius:8px;font-size:14px;">${escape(v.message)}</p>
        ` : ''}
        <p style="margin:0;color:#71717a;font-size:12px;">
          A reply goes directly to the buyer and shares your email address. Use the details only for this request.
        </p>
      `,
    }),
    text: `New lead from FlightSales\n\nName: ${v.userName}\nEmail: ${v.userEmail}\n${v.userPhone ? `Phone: ${v.userPhone}\n` : ''}${v.listingTitle ? `Aircraft: ${v.listingTitle}\n` : ''}${v.message ? `\nMessage:\n${v.message}` : ''}`,
  }),

  // A transport acceptance is not evidence of inbox placement or a reply.
  'affiliate.lead_confirmation': (v) => {
    const details = ['your name', 'email', v.userPhone && 'phone', v.message && 'message',
      v.listingTitle && 'aircraft title, price and listing link'].filter(Boolean).join(', ');
    return {
      subject: `Your enquiry to ${v.partnerName}`,
      html: shell({
        preheader: 'Your request was accepted for delivery.',
        body: `
          <h2 style="font-size:18px;margin:0 0 12px;">Service enquiry</h2>
          <p>Your request to <strong>${escape(v.partnerName)}</strong> was accepted for delivery.</p>
          <p>The request included ${escape(details)}.</p>
          <p>If you did not request this, <a href="${SITE}/contact">contact FlightSales</a>.</p>
        `,
      }),
      text: `Your request to ${v.partnerName} was accepted for delivery. It included ${details}. If you did not request this, contact FlightSales at ${SITE}/contact.`,
    };
  },

  // Optional onboarding copy. Sending requires separate marketing permission.
  'onboarding.day2': () => ({
    subject: 'Preparing your aircraft listing',
    html: shell({
      preheader: 'Gather your aircraft details and photos.',
      body: `<h2>Preparing your aircraft listing</h2>
        <p>Gather the aircraft details, current hours, asking price and recent photos you have permission to publish. Check the information before submitting it for review.</p>
        ${btn(SITE+'/sell', 'Prepare listing')}
        <p>Reply “unsubscribe” to stop FlightSales listing tips.</p>`,
    }),
    text: `Gather your aircraft details, asking price, current hours and recent authorised photos. Prepare your listing at ${SITE}/sell\n\nReply “unsubscribe” to stop FlightSales listing tips.`,
  }),
  'onboarding.day7': () => ({
    subject: 'Help with a FlightSales listing',
    html: shell({
      preheader: 'Ask about photos, specifications or submitting a listing.',
      body: `<h2>Need help with a listing?</h2>
        <p>Use the FlightSales contact form to ask about photos, specifications or submitting a listing. Leave out payment details, private logbooks and identity documents.</p>
        ${btn(SITE+'/contact', 'Contact FlightSales')}
        <p>Reply “unsubscribe” to stop FlightSales listing tips.</p>`,
    }),
    text: `Ask about photos, specifications or submitting a listing at ${SITE}/contact. Leave out payment details, private logbooks and identity documents.\n\nReply “unsubscribe” to stop FlightSales listing tips.`,
  }),
};

function escape(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function renderTemplate(name, vars = {}) {
  const fn = TEMPLATES[name];
  if (!fn) return null;
  return fn(vars);
}

export const TEMPLATE_NAMES = Object.keys(TEMPLATES);
