// Display gate only; server authorization and RLS remain authoritative.
// user_metadata is user-editable and must never establish verification.
export function isVerified(user) {
  if (!user) return true; // Anonymous flows handle sign-in separately.
  return Boolean(user.email_confirmed_at || user.app_metadata?.email_verified === true);
}
