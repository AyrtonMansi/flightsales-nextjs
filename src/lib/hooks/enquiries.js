import { useSellerPage } from './sellerPage';
import { supabase } from '../supabase';

// useMyEnquiries — seller view: enquiries against the user's own
// listings. Filters at the DB layer via the foreign join
// (aircraft.user_id), so we don't rely solely on RLS to keep cross-
// seller enquiries out of the response.
//
// Enquiries are created by the /api/enquiries and /api/contact routes only —
// they rate-limit, verify Turnstile, check the listing is available and send
// the notifications. The browser has no insert access to this table.

export function useMyEnquiries(userId,filter) {
  const {rows:enquiries,loading,pager,stats,refetch}=useSellerPage(userId,'enquiries',filter);

  const updateStatus = async (id, status) => {
    // The error was previously discarded, so a status the DB's CHECK
    // constraint rejects (e.g. a value the UI offers that isn't in the
    // constraint's allow-list) still flipped local state as if it had
    // saved — reload and it silently reverts. Surface the failure instead.
    const { error } = await supabase.from('enquiries').update({ status }).eq('id', id).select('id').single();
    if (error) throw error;
    refetch();
  };

  return { enquiries, loading, pager, stats, refetch, updateStatus };
}
