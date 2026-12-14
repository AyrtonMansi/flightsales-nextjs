const tabs = ['overview', 'saved', 'listings', 'enquiries', 'profile', 'business', 'bulk'];

export function dashboardTab(value) {
  return tabs.includes(value) ? value : 'overview';
}

export function dashboardPath(tab) {
  const selected = dashboardTab(tab);
  return selected === 'overview' ? '/dashboard' : '/dashboard?tab=' + selected;
}

// Only carry destinations that FlightSales generates through authentication.
export function accountDestination(raw) {
  if (raw === '/sell') return raw;
  if (raw?.startsWith('/dashboard?')) {
    return dashboardPath(new URLSearchParams(raw.slice('/dashboard?'.length)).get('tab'));
  }
  return '/dashboard';
}

export function confirmationUrl(origin, next) {
  return origin + '/auth/callback?next=' + encodeURIComponent(accountDestination(next));
}
