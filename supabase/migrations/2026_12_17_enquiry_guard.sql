-- Apply after launch control. An active partner record alone is insufficient
-- for publication or transfer. No recipient is authorised by this migration.
BEGIN;
CREATE TABLE IF NOT EXISTS public.affiliate_authorisations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  affiliate_id uuid NOT NULL REFERENCES public.affiliates(id) ON DELETE RESTRICT,
  decision_ref text NOT NULL CHECK (btrim(decision_ref) <> ''),
  disclosure text NOT NULL CHECK (btrim(disclosure) <> ''),
  approved_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > approved_at),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS fs_current_authorisation
  ON public.affiliate_authorisations(affiliate_id) WHERE revoked_at IS NULL;
ALTER TABLE public.affiliate_authorisations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.affiliate_authorisations FROM PUBLIC,anon,authenticated,service_role;

-- The SQL operator records owner approval against the reviewed identity,
-- destination, eligibility and disclosure. Any edit requires fresh approval.
CREATE OR REPLACE FUNCTION public.fs_revoke_referral() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.affiliate_authorisations SET revoked_at=clock_timestamp()
    WHERE affiliate_id=OLD.id AND revoked_at IS NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_revoke_referral() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_revoke_referral ON public.affiliates;
CREATE TRIGGER fs_revoke_referral AFTER UPDATE ON public.affiliates
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION public.fs_revoke_referral();

CREATE OR REPLACE VIEW public.affiliates_public AS
  SELECT a.id,a.slug,a.name,a.type,a.logo_url,a.website_url,a.description,a.cta_text,
    a.min_listing_price,a.max_listing_price,a.categories,a.states,a.display_priority,
    r.id AS authorisation_id,r.disclosure
  FROM public.affiliates a JOIN public.affiliate_authorisations r ON r.affiliate_id=a.id
  WHERE a.status='active' AND r.revoked_at IS NULL AND r.approved_at<=now() AND r.expires_at>now()
    AND public.fs_market_open();
GRANT SELECT ON public.affiliates_public TO anon,authenticated,service_role;

ALTER TABLE public.affiliate_leads
  ADD COLUMN IF NOT EXISTS authorisation_id uuid REFERENCES public.affiliate_authorisations(id),
  ADD COLUMN IF NOT EXISTS consent_version text,
  ADD COLUMN IF NOT EXISTS consented_at timestamptz;

-- Close the gap between form validation and INSERT. The trigger can read
-- the private release row and Auth records but cannot be called as an RPC.
CREATE OR REPLACE FUNCTION public.fs_guard_submission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  item uuid;
  partner public.affiliates;
  aircraft public.aircraft;
BEGIN
  IF NOT public.fs_is_privileged() THEN RAISE EXCEPTION 'submission_denied'; END IF;
  IF TG_TABLE_NAME='enquiries' THEN
    IF NEW.type='contact' AND NEW.aircraft_id IS NULL AND NEW.finance_status IS NULL THEN RETURN NEW; END IF;
    IF NEW.type IS DISTINCT FROM 'enquiry' OR NEW.aircraft_id IS NULL OR NEW.finance_status IS NOT NULL THEN
      RAISE EXCEPTION 'submission_denied';
    END IF;
  END IF;
  PERFORM FROM public.market_release WHERE singleton AND is_open FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;

  IF TG_TABLE_NAME='affiliate_leads' THEN
    IF NEW.consent_version IS DISTINCT FROM 'referral-v1' THEN RAISE EXCEPTION 'submission_denied'; END IF;
    SELECT a.* INTO partner FROM public.affiliates a
      JOIN public.affiliate_authorisations r ON r.affiliate_id=a.id
      WHERE a.id=NEW.affiliate_id AND a.status='active' AND r.id=NEW.authorisation_id
        AND r.revoked_at IS NULL AND r.approved_at<=clock_timestamp() AND r.expires_at>clock_timestamp()
      FOR SHARE OF a,r;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    PERFORM FROM public.profiles p JOIN auth.users u ON p.id=u.id
      WHERE p.id=NEW.user_id AND p.suspended_at IS NULL AND u.email_confirmed_at IS NOT NULL
        AND lower(u.email)=NEW.user_email FOR SHARE OF p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    NEW.consented_at := clock_timestamp();
    item := NEW.listing_id;
  ELSE
    item := NEW.aircraft_id;
  END IF;

  -- Allow safety reports on published sold pages, even after expiry.
  IF TG_TABLE_NAME='listing_reports' THEN
    PERFORM FROM public.aircraft WHERE id=item AND status IN ('active','sold') FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    RETURN NEW;
  END IF;
  IF item IS NOT NULL THEN
    SELECT a.* INTO aircraft FROM public.aircraft a
      JOIN public.profiles p ON p.id=a.user_id JOIN auth.users u ON u.id=p.id
      WHERE a.id=item AND a.status='active' AND a.expires_at>clock_timestamp()
        AND p.suspended_at IS NULL AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
      FOR SHARE OF a,p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
  END IF;
  IF TG_TABLE_NAME='affiliate_leads' THEN
    IF aircraft.user_id=NEW.user_id
      OR (partner.min_listing_price IS NOT NULL AND (aircraft.price>=partner.min_listing_price) IS NOT TRUE)
      OR (partner.max_listing_price IS NOT NULL AND (aircraft.price<=partner.max_listing_price) IS NOT TRUE)
      OR (cardinality(partner.categories)>0 AND (aircraft.category=ANY(partner.categories)) IS NOT TRUE)
      OR (cardinality(partner.states)>0 AND (aircraft.state=ANY(partner.states)) IS NOT TRUE)
    THEN RAISE EXCEPTION 'submission_denied'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_guard_submission() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_guard_submission ON public.enquiries;
CREATE TRIGGER fs_guard_submission BEFORE INSERT ON public.enquiries
  FOR EACH ROW EXECUTE FUNCTION public.fs_guard_submission();
DROP TRIGGER IF EXISTS fs_guard_submission ON public.listing_reports;
CREATE TRIGGER fs_guard_submission BEFORE INSERT ON public.listing_reports
  FOR EACH ROW EXECUTE FUNCTION public.fs_guard_submission();
DROP TRIGGER IF EXISTS fs_guard_submission ON public.affiliate_leads;
CREATE TRIGGER fs_guard_submission BEFORE INSERT ON public.affiliate_leads
  FOR EACH ROW EXECUTE FUNCTION public.fs_guard_submission();
COMMIT;
