BEGIN;
CREATE OR REPLACE FUNCTION public.fs_seller_totals() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH mine AS (SELECT id,status,view_count,created_at,specs FROM public.aircraft WHERE user_id=(SELECT auth.uid())),
      inbox AS (SELECT e.status FROM public.enquiries e JOIN mine ON mine.id=e.aircraft_id)
 SELECT jsonb_build_object(
   'listings',count(*),'activeListings',count(*) FILTER(WHERE status='active'),
   'pendingListings',count(*) FILTER(WHERE status='pending' AND specs->>'photos_pending' IS DISTINCT FROM 'true'),
   'aged',count(*) FILTER(WHERE status='active' AND created_at<=now()-interval '45 days'),
   'totalViews',coalesce(sum(view_count),0),
   'newEnquiries',(SELECT count(*) FROM inbox WHERE status='new'),
   'open',(SELECT count(*) FROM inbox WHERE status NOT IN ('sold','archived','spam')),
   'messages',(SELECT count(*) FROM inbox WHERE status<>'spam')
 ) FROM mine;
$$;
REVOKE ALL ON FUNCTION public.fs_seller_totals() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fs_seller_totals() TO authenticated;
CREATE INDEX IF NOT EXISTS idx_seller_recent ON public.aircraft(user_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_enquiry_recent ON public.enquiries(aircraft_id,created_at DESC,id);
COMMIT;
