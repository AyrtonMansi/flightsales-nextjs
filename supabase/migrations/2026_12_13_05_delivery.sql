BEGIN;
-- Archive and enqueue together. A provider outage must not lose expiry notices.
CREATE TABLE IF NOT EXISTS public.expiry_notices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 aircraft_id uuid NOT NULL REFERENCES public.aircraft(id) ON DELETE CASCADE,
 expired_at timestamptz NOT NULL,
 UNIQUE (aircraft_id,expired_at)
);
ALTER TABLE public.expiry_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.expiry_notices FROM anon,authenticated;
GRANT ALL ON public.expiry_notices TO service_role;
CREATE OR REPLACE FUNCTION public.fs_expire_batch(cutoff timestamptz) RETURNS integer
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer;
BEGIN
 WITH due AS (
   SELECT id FROM public.aircraft WHERE status='active' AND expires_at<=least(cutoff,now())
   ORDER BY expires_at,id LIMIT 250 FOR UPDATE SKIP LOCKED
 ), expired AS (
   UPDATE public.aircraft a SET status='archived',featured=false FROM due
     WHERE a.id=due.id RETURNING a.id,a.expires_at
 )
 INSERT INTO public.expiry_notices(aircraft_id,expired_at) SELECT * FROM expired ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.fs_expire_batch(timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_expire_batch(timestamptz) TO service_role;
CREATE INDEX IF NOT EXISTS idx_active_expiry ON public.aircraft(expires_at,id) WHERE status='active';

CREATE OR REPLACE FUNCTION public.fs_renew_listing(owner_id uuid,item uuid)
RETURNS public.aircraft LANGUAGE plpgsql SET search_path='' AS $$
DECLARE renewed public.aircraft;
BEGIN
 UPDATE public.aircraft a SET expires_at=a.expires_at+interval '60 days',renewal_reminder_sent_at=NULL
   WHERE a.id=item AND a.user_id=owner_id AND a.status='active'
     AND a.expires_at>now() AND a.expires_at<=now()+interval '7 days'
     AND EXISTS (SELECT FROM public.profiles p WHERE p.id=owner_id AND p.suspended_at IS NULL
       AND (p.account_type IS DISTINCT FROM 'business' OR p.abn_verified_at IS NOT NULL))
   RETURNING a.* INTO STRICT renewed;
 RETURN renewed;
END $$;
REVOKE ALL ON FUNCTION public.fs_renew_listing(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_renew_listing(uuid,uuid) TO service_role;

-- Avoid a row-capped client-side join to check for prior inventory.
CREATE OR REPLACE VIEW public.fs_onboarding WITH (security_barrier=true) AS
 SELECT p.id,p.email,p.full_name,p.created_at,p.onboarding_step_sent
 FROM public.profiles p WHERE p.suspended_at IS NULL AND p.email IS NOT NULL
 AND NOT EXISTS (SELECT FROM public.aircraft a WHERE a.user_id=p.id);
REVOKE ALL ON public.fs_onboarding FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.fs_onboarding TO service_role;
-- PostgreSQL 14 relies on the service-only grants above.
-- From 15 onwards also evaluate base-table RLS with the caller's identity.
DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 150000 THEN
    ALTER VIEW public.fs_onboarding SET (security_invoker=true);
  END IF;
END $$;
COMMIT;
