-- Requires 2026_12_15_launch_control.sql. No auth user, profile or aircraft.
BEGIN;
CREATE TABLE IF NOT EXISTS public.buyer_alerts (
  email_hash text PRIMARY KEY CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  email text CHECK (email = lower(btrim(email)) AND length(email) <= 254
    AND email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    AND email_hash = encode(sha256(convert_to(email,'UTF8')),'hex')),
  suppressed_at timestamptz,
  suppression_reason text CHECK (suppression_reason IN ('unsubscribe','manual','complaint','bounce')),
  is_test boolean NOT NULL DEFAULT false,
  CHECK ((suppressed_at IS NULL) = (email IS NOT NULL)),
  CHECK ((suppressed_at IS NULL) = (suppression_reason IS NULL))
);
-- Preserve withdrawal rights across retries, even if confirmation has expired.
CREATE TABLE IF NOT EXISTS public.buyer_alert_requests (
  confirm_hash text PRIMARY KEY CHECK (confirm_hash ~ '^[0-9a-f]{64}$'),
  unsubscribe_hash text NOT NULL UNIQUE CHECK (unsubscribe_hash ~ '^[0-9a-f]{64}$' AND unsubscribe_hash <> confirm_hash),
  email_hash text NOT NULL REFERENCES public.buyer_alerts(email_hash),
  source text NOT NULL CHECK (source IN ('plane_sales','aus_flying','light_aircraft','aviation_trader',
    'aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral','search','direct')),
  consent_version text NOT NULL CHECK (consent_version='buyer-launch-v1'),
  requested_at timestamptz NOT NULL DEFAULT now(),
  provider_id text UNIQUE CHECK (provider_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  confirmed_at timestamptz CHECK (confirmed_at >= requested_at AND confirmed_at < requested_at + interval '24 hours')
);
CREATE INDEX IF NOT EXISTS fs_buyer_recent ON public.buyer_alert_requests(email_hash,requested_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS fs_buyer_confirmed ON public.buyer_alert_requests(email_hash)
  WHERE confirmed_at IS NOT NULL;
ALTER TABLE public.buyer_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_alert_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.buyer_alerts, public.buyer_alert_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fs_buyer_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL)
$$;

CREATE OR REPLACE FUNCTION public.fs_buyer_request(address text, channel text, consent text, proof text, withdrawal text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  normalised text := lower(btrim(address));
  fingerprint text := encode(sha256(convert_to(normalised,'UTF8')),'hex');
BEGIN
  PERFORM FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'intake_closed'; END IF;
  INSERT INTO public.buyer_alerts(email_hash,email) VALUES(fingerprint,normalised)
    ON CONFLICT (email_hash) DO NOTHING;
  -- Serialise requests, confirmation and suppression for one mailbox.
  PERFORM FROM public.buyer_alerts WHERE email_hash=fingerprint AND suppressed_at IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (
    SELECT FROM public.buyer_alert_requests WHERE email_hash=fingerprint
    AND (confirmed_at IS NOT NULL OR requested_at > now() - interval '10 minutes')
  ) THEN RETURN false; END IF;
  INSERT INTO public.buyer_alert_requests(confirm_hash,unsubscribe_hash,email_hash,source,consent_version)
    VALUES(proof,withdrawal,fingerprint,channel,consent);
  RETURN true;
END $$;

-- Provider acceptance is evidence of hand-off, not inbox delivery. Possession
-- of the random emailed token still works if the acceptance callback was lost.
CREATE OR REPLACE FUNCTION public.fs_buyer_sent(proof text, receipt text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.buyer_alert_requests SET provider_id=receipt
    WHERE confirm_hash=proof AND receipt IS NOT NULL AND (provider_id IS NULL OR provider_id=receipt);
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.fs_buyer_confirm(proof text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE fingerprint text;
BEGIN
  PERFORM FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT email_hash INTO fingerprint FROM public.buyer_alert_requests WHERE confirm_hash=proof
    AND requested_at <= now() AND requested_at > now() - interval '24 hours';
  PERFORM FROM public.buyer_alerts WHERE email_hash=fingerprint AND suppressed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM public.buyer_alert_requests WHERE email_hash=fingerprint AND confirmed_at IS NOT NULL)
    THEN RETURN false; END IF;
  UPDATE public.buyer_alert_requests SET confirmed_at=now() WHERE confirm_hash=proof;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.fs_buyer_unsubscribe(proof text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE fingerprint text;
BEGIN
  SELECT email_hash INTO fingerprint FROM public.buyer_alert_requests WHERE unsubscribe_hash=proof;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.buyer_alerts SET email=NULL, suppressed_at=now(), suppression_reason='unsubscribe'
    WHERE email_hash=fingerprint AND suppressed_at IS NULL;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.fs_buyer_ready(), public.fs_buyer_request(text,text,text,text,text),
  public.fs_buyer_sent(text,text), public.fs_buyer_confirm(text), public.fs_buyer_unsubscribe(text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_buyer_ready(), public.fs_buyer_request(text,text,text,text,text),
  public.fs_buyer_sent(text,text), public.fs_buyer_confirm(text), public.fs_buyer_unsubscribe(text)
  TO service_role;
COMMIT;
