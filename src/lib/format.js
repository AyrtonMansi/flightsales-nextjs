// Format helpers extracted from the FlightSalesApp monolith.
// Kept as pure functions (no React imports) so they can be used in
// server components, client components, or unit tests interchangeably.

export const formatPriceFull = (p) =>
  new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 }).format(p);

export const formatHours = (h) => h != null && h !== '' && Number.isFinite(Number(h))
  ? Number(h).toLocaleString('en-AU') + ' hrs'
  : 'N/A';

export const timeAgo = (d) => {
  if (!d) return "";
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "1 week ago";
  if (days < 30) return `${Math.floor(days/7)} weeks ago`;
  if (days < 60) return "1 month ago";
  if (days < 365) return `${Math.floor(days/30)} months ago`;
  if (days < 730) return "1 year ago";
  return `${Math.floor(days/365)} years ago`;
};

export const isJustListed = (listing) => {
  const d = listing?.created_at || listing?.created;
  if (!d) return false;
  return (Date.now() - new Date(d).getTime()) < 7 * 86400000;
};

// Map full DB category names to compact display names used on cards.
export const getCategoryDisplayName = (category) => {
  const mapping = {
    "Single Engine Piston": "Piston",
    "Multi Engine Piston": "Piston",
    "Turboprop": "Turboprop",
    "Light Jet": "Jet",
    "Midsize Jet": "Jet",
    "Heavy Jet": "Jet",
    "Helicopter": "Helicopter",
    "Gyrocopter": "Gyrocopter",
    "Ultralight": "Ultralight",
    "LSA": "LSA",
    "Warbird": "Warbird",
    "Glider": "Glider",
    "Amphibious/Seaplane": "Amphibious",
  };
  return mapping[category] || category;
};

// "2026-09-01" → "1 Sep 2026". Parsed as a calendar date (no timezone shift)
// and formatted identically on server and client.
export const formatDate = (value) => {
  if (!value) return '';
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = match ? new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
};
