import { recoveryClient, supabase } from './supabase';

// The browser client requests implicit recovery links. Never fall back to
// an existing browser login when a link fails, expires or has been used.
async function accountMatches(id) {
  const { data, error } = await supabase.auth.getSession();
  return !error && (!data.session || data.session.user?.id === id);
}

export async function beginRecovery() {
  const link = new URL(window.location.href);
  const fields = new URLSearchParams(link.hash.slice(1));
  window.history.replaceState(window.history.state, '', link.pathname);
  if (link.pathname !== '/auth/reset-password' ||
      [fields, link.searchParams].some(params => ['error','error_code','error_description'].some(key => params.has(key))) ||
      fields.get('type') !== 'recovery' ||
      ['type','access_token','refresh_token'].some(key => fields.getAll(key).length !== 1 || !fields.get(key))) return null;

  const { auth } = recoveryClient();
  const { data, error } = await auth.setSession({
    access_token: fields.get('access_token'),
    refresh_token: fields.get('refresh_token'),
  });
  const user = data?.user;
  if (error || !user?.id || !user.email || data.session?.user?.id !== user.id) return null;
  if (!await accountMatches(user.id)) return { conflict: true };

  // The SDK verifies the link with Auth. Only this in-memory auth client
  // may write the password, even if another tab switches the shared user.
  return {
    email: user.email,
    async change(password) {
      if (!await accountMatches(user.id)) return 'conflict';
      const verified = await auth.getUser();
      if (verified.error || verified.data.user?.id !== user.id || verified.data.user.email !== user.email) return 'expired';
      const updated = await auth.updateUser({ password });
      if (updated.error?.code === 'same_password') return 'same';
      if (updated.error || updated.data.user?.id !== user.id) return 'failed';
      return 'updated';
    },
  };
}
