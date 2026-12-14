-- Requires buyer alerts and delivery. Signed provider outcomes only.
BEGIN;
CREATE TABLE IF NOT EXISTS public.email_delivery_outcomes (
  message_hash text NOT NULL CHECK (message_hash ~ '^[0-9a-f]{64}$'),
  kind text NOT NULL CHECK (kind IN ('delivered','delayed','failed','bounce_review','hard_bounce','complaint','suppressed')),
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(message_hash,kind)
);
CREATE INDEX IF NOT EXISTS fs_mail_feedback_recent ON public.email_delivery_outcomes(received_at);
ALTER TABLE public.email_delivery_outcomes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_delivery_outcomes FROM PUBLIC,anon,authenticated,service_role;

-- One recipient per app message. The provider may replay events out of order.
-- A delivery receipt never releases a hold or reactivates a permission.
CREATE OR REPLACE FUNCTION public.fs_record_mail_outcome(
  message_hash text, outcome text, occurred_at timestamptz, mailbox_hash text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  cause text := CASE outcome WHEN 'hard_bounce' THEN 'bounce' WHEN 'complaint' THEN 'complaint'
                WHEN 'suppressed' THEN 'manual' END;
BEGIN
  IF message_hash IS NULL OR message_hash !~ '^[0-9a-f]{64}$' OR occurred_at IS NULL OR NOT isfinite(occurred_at)
    OR outcome IS NULL OR outcome NOT IN ('delivered','delayed','failed','bounce_review','hard_bounce','complaint','suppressed')
    OR (cause IS NULL) <> (mailbox_hash IS NULL) OR mailbox_hash !~ '^[0-9a-f]{64}$'
  THEN RETURN false; END IF;
  INSERT INTO public.email_delivery_outcomes(message_hash,kind,occurred_at)
    VALUES(message_hash,outcome,occurred_at) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR cause IS NULL THEN RETURN true; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(mailbox_hash,0));
  UPDATE public.buyer_alerts SET email=NULL,suppressed_at=now(),suppression_reason=cause
    WHERE email_hash=mailbox_hash AND suppressed_at IS NULL;
  INSERT INTO public.email_suppressions(email_hash,scope,reason)
    VALUES(mailbox_hash,'all',cause) ON CONFLICT DO NOTHING;
  UPDATE public.email_permissions SET withdrawn_at=greatest(now(),consented_at)
    WHERE email_hash=mailbox_hash AND withdrawn_at IS NULL;
  RETURN true;
END $$;

-- Count each event kind once per message, using time received so late
-- provider notifications remain visible to the next support shift.
CREATE OR REPLACE FUNCTION public.fs_mail_outcomes_24h() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object(
    'delivered',count(*) FILTER (WHERE kind='delivered'),
    'delayed',count(*) FILTER (WHERE kind='delayed'),
    'failed',count(*) FILTER (WHERE kind='failed'),
    'bounce_review',count(*) FILTER (WHERE kind='bounce_review'),
    'hard_bounce',count(*) FILTER (WHERE kind='hard_bounce'),
    'complaint',count(*) FILTER (WHERE kind='complaint'),
    'suppressed',count(*) FILTER (WHERE kind='suppressed')
  ) FROM public.email_delivery_outcomes WHERE received_at>=now()-interval '24 hours'
$$;
REVOKE ALL ON FUNCTION public.fs_record_mail_outcome(text,text,timestamptz,text),public.fs_mail_outcomes_24h()
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_record_mail_outcome(text,text,timestamptz,text),public.fs_mail_outcomes_24h()
  TO service_role;

CREATE OR REPLACE FUNCTION public.fs_buyer_request(address text, channel text, consent text, proof text, withdrawal text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  normalised text := lower(btrim(address));
  fingerprint text := encode(sha256(convert_to(normalised,'UTF8')),'hex');
BEGIN
  PERFORM FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'intake_closed'; END IF;
  -- Serialise a new request with a provider hold even before a buyer row exists.
  PERFORM pg_advisory_xact_lock(hashtextextended(fingerprint,0));
  IF EXISTS (SELECT FROM public.email_suppressions s
    WHERE s.email_hash=fingerprint AND s.scope IN ('all','promotions')) THEN RETURN false; END IF;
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
COMMIT;
