'use client';

// Existing optional Plausible custom events only. A finite vocabulary means
// extra keys, IDs, search text and unrecognised labels never become props.
const allowed = {
  search_submit: { source: ['home', 'buy_ai'] },
  search_completed: { outcome: ['matches', 'empty', 'unavailable'] },
  sort_change: { sort: ['newest', 'price-asc', 'price-desc', 'hours-low'] },
  filter_reset: { via: ['chips'] },
  quicklook_open: {},
  listing_submitted: { photos: [true, false] },
  listing_submit_failed: { stage: ['photos', 'details'] },
  enquiry_submit: { source: ['listing'] },
  enquiry_failed: { source: ['listing'] },
};

export function track(event, props) {
  if (typeof window === 'undefined' || typeof event !== 'string' || !Object.hasOwn(allowed, event)) return;
  try {
    const fn = window.plausible;
    if (typeof fn !== 'function') return;
    const safe = {};
    for (const [key, values] of Object.entries(allowed[event])) {
      const value = props?.[key];
      if (values.includes(value)) safe[key] = value;
    }
    fn(event, Object.keys(safe).length ? { props: safe } : undefined);
  } catch {
    // Reporting must never break a buyer or seller workflow.
  }
}
