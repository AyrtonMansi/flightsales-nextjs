const messages = {
  captcha_failed: 'Complete the verification check again, then retry.',
  rate_limited: 'Too many attempts. Please wait before trying again.',
  too_long: 'Please shorten the message or contact details.',
  missing_fields: 'Please complete all required fields.',
  invalid_email: 'Enter a valid email address.',
  listing_not_found: 'This listing is no longer available.',
  listing_not_available: 'This aircraft is no longer available for enquiries.',
  abuse_protection_unavailable: 'Verification is temporarily unavailable. Please try again shortly.',
};
export function formError(code) {
  return Object.hasOwn(messages, code) ? messages[code] : 'We could not confirm delivery. Check your connection and try again.';
}
