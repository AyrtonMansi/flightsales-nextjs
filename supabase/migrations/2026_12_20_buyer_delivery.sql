-- One opening announcement per confirmed buyer. No API role can approve a
-- recipient list, change the copy version, inspect the ledger or reset a send.
BEGIN;
CREATE TABLE IF NOT EXISTS public.buyer_opening_approvals (
  reference text PRIMARY KEY CHECK (length(btrim(reference)) BETWEEN 8 AND 120),
  release_ref text NOT NULL REFERENCES public.release_decisions(reference),
  authorised_by uuid NOT NULL REFERENCES public.profiles(id),
  approved_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  copy_version text NOT NULL CHECK (copy_version='buyer-opening-v1'),
  audience_snapshot text NOT NULL CHECK (audience_snapshot ~ '^[0-9a-f]{64}$'),
  recipients integer NOT NULL CHECK (recipients>0)
);
CREATE TABLE IF NOT EXISTS public.buyer_opening_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_hash text UNIQUE NOT NULL REFERENCES public.buyer_alerts(email_hash),
  confirm_hash text NOT NULL REFERENCES public.buyer_alert_requests(confirm_hash),
  approval_ref text NOT NULL REFERENCES public.buyer_opening_approvals(reference),
  unsubscribe_hash text UNIQUE CHECK (unsubscribe_hash ~ '^[0-9a-f]{64}$'),
  message_hash text CHECK (message_hash ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','accepted','skipped','held')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  first_attempt_at timestamptz,
  due_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  prepared_at timestamptz,
  provider_id text UNIQUE CHECK (provider_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  finished_at timestamptz,
  CHECK ((state='leased')=(lease IS NOT NULL)),
  CHECK ((state='accepted')=(provider_id IS NOT NULL)),
  CHECK ((state IN ('accepted','skipped','held'))=(finished_at IS NOT NULL)),
  CHECK ((unsubscribe_hash IS NULL)=(message_hash IS NULL))
);
CREATE INDEX IF NOT EXISTS fs_due_buyer_opening ON public.buyer_opening_delivery(due_at,id)
  WHERE state IN ('pending','leased');
ALTER TABLE public.buyer_opening_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_opening_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.buyer_opening_approvals,public.buyer_opening_delivery
  FROM PUBLIC,anon,authenticated,service_role;

-- Scoped seller opt-outs have no effect on a separately requested buyer alert.
CREATE OR REPLACE VIEW public.fs_opening_eligible WITH (security_barrier=true) AS
SELECT b.email_hash,r.confirm_hash FROM public.buyer_alerts b
JOIN public.buyer_alert_requests r USING(email_hash)
JOIN public.market_release m ON m.singleton AND m.is_open
WHERE b.suppressed_at IS NULL AND NOT b.is_test AND b.email IS NOT NULL
  AND r.consent_version='buyer-launch-v1' AND r.confirmed_at<=m.first_opened_at
  AND NOT EXISTS (SELECT FROM public.email_suppressions s WHERE s.email_hash=b.email_hash
    AND s.scope IN ('all','promotions'));
CREATE OR REPLACE VIEW public.fs_opening_audience WITH (security_barrier=true) AS
SELECT count(*) AS recipients,
  encode(sha256(convert_to(string_agg(e.email_hash||e.confirm_hash,',' ORDER BY e.email_hash),'UTF8')),'hex') AS snapshot
FROM public.fs_opening_eligible e LEFT JOIN public.buyer_opening_delivery d USING(email_hash)
WHERE d.id IS NULL OR d.state='pending' OR (d.state='leased' AND d.due_at<=now());

-- A relock invalidates the authorisation even if the same code later reopens.
CREATE OR REPLACE VIEW public.fs_opening_active WITH (security_barrier=true) AS
SELECT a.reference,r.candidate FROM public.buyer_opening_approvals a
JOIN public.market_release m ON m.singleton AND m.is_open
JOIN public.release_decisions r ON r.reference=a.release_ref AND r.used_at=m.changed_at
JOIN public.profiles p ON p.id=a.authorised_by AND p.role='admin' AND p.suspended_at IS NULL
WHERE a.revoked_at IS NULL AND a.approved_at BETWEEN now()-interval '24 hours' AND now()
  AND a.copy_version='buyer-opening-v1';
REVOKE ALL ON public.fs_opening_eligible,public.fs_opening_audience,public.fs_opening_active
  FROM PUBLIC,anon,authenticated,service_role;

-- The operator verifies the separate owner decision, delivery limits, copy
-- version and aggregate audience outside the API, after public launch checks.
CREATE OR REPLACE FUNCTION public.fs_approve_buyer_opening(actor uuid,decision text,release_ref text,
    expected_snapshot text,copy_version text)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE audience record;
BEGIN
  IF decision IS NULL OR btrim(decision)=release_ref OR copy_version IS DISTINCT FROM 'buyer-opening-v1'
    OR NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL)
    THEN RAISE EXCEPTION 'buyer_decision_required'; END IF;
  PERFORM FROM public.market_release m JOIN public.release_decisions r ON r.used_at=m.changed_at
    WHERE m.singleton AND m.is_open AND r.reference=release_ref FOR SHARE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'buyer_market_closed'; END IF;
  LOCK TABLE public.buyer_alerts,public.email_suppressions,public.buyer_opening_delivery IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT FROM public.buyer_opening_delivery WHERE state='leased' AND due_at>now())
    THEN RAISE EXCEPTION 'in_flight'; END IF;
  UPDATE public.buyer_opening_delivery SET state='pending',lease=NULL WHERE state='leased' AND due_at<=now();
  SELECT * INTO audience FROM public.fs_opening_audience;
  IF audience.recipients=0 OR expected_snapshot IS DISTINCT FROM audience.snapshot THEN
    RAISE EXCEPTION 'buyer_audience_changed';
  END IF;
  UPDATE public.buyer_opening_approvals SET revoked_at=now() WHERE revoked_at IS NULL;
  INSERT INTO public.buyer_opening_approvals(reference,release_ref,authorised_by,copy_version,audience_snapshot,recipients)
    VALUES(btrim(decision),release_ref,actor,copy_version,expected_snapshot,audience.recipients);
  INSERT INTO public.buyer_opening_delivery(email_hash,confirm_hash,approval_ref)
    SELECT email_hash,confirm_hash,btrim(decision) FROM public.fs_opening_eligible
    ON CONFLICT (email_hash) DO UPDATE SET approval_ref=excluded.approval_ref
      WHERE buyer_opening_delivery.state='pending';
  RETURN audience.recipients;
END $$;
REVOKE ALL ON FUNCTION public.fs_approve_buyer_opening(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

-- Return opaque identifiers only. The mailbox is resolved immediately before
-- the single network attempt, after the signed withdrawal link is prepared.
CREATE OR REPLACE FUNCTION public.fs_claim_buyer_opening(build_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.buyer_opening_delivery;
BEGIN
  IF NOT EXISTS (SELECT FROM public.fs_opening_active WHERE candidate=build_sha) THEN
    RETURN jsonb_build_object('state','blocked');
  END IF;
  SELECT d.* INTO job FROM public.buyer_opening_delivery d JOIN public.fs_opening_active a
    ON a.reference=d.approval_ref AND a.candidate=build_sha
    WHERE d.state IN ('pending','leased') AND d.due_at<=now()
    ORDER BY d.due_at,d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF job.attempts>=3 OR job.first_attempt_at<=now()-interval '20 hours' THEN
    UPDATE public.buyer_opening_delivery SET state='held',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','held');
  END IF;
  UPDATE public.buyer_opening_delivery SET state='leased',lease=gen_random_uuid(),prepared_at=NULL,
    due_at=now()+interval '5 minutes',attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,now())
    WHERE id=job.id RETURNING * INTO job;
  RETURN jsonb_build_object('state','leased','id',job.id,'lease',job.lease);
END $$;

CREATE OR REPLACE FUNCTION public.fs_prepare_buyer_opening(job_id uuid,lease_id uuid,build_sha text,
    withdrawal text,payload_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.buyer_opening_delivery; destination text;
BEGIN
  SELECT * INTO job FROM public.buyer_opening_delivery WHERE id=job_id AND state='leased'
    AND lease=lease_id AND prepared_at IS NULL AND due_at>now() FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.fs_opening_active
      WHERE reference=job.approval_ref AND candidate=build_sha) THEN
    RETURN jsonb_build_object('state','blocked');
  END IF;
  IF withdrawal IS NULL OR payload_hash IS NULL OR (job.message_hash IS NOT NULL AND
    (job.message_hash<>payload_hash OR job.unsubscribe_hash<>withdrawal)) THEN
    UPDATE public.buyer_opening_delivery SET state='held',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','held');
  END IF;
  SELECT b.email INTO destination FROM public.buyer_alerts b JOIN public.fs_opening_eligible e USING(email_hash)
    WHERE b.email_hash=job.email_hash AND e.confirm_hash=job.confirm_hash
      AND b.suppressed_at IS NULL AND NOT b.is_test FOR SHARE OF b;
  IF destination IS NULL THEN
    UPDATE public.buyer_opening_delivery SET state='skipped',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','skipped');
  END IF;
  UPDATE public.buyer_opening_delivery SET prepared_at=now(),unsubscribe_hash=withdrawal,message_hash=payload_hash
    WHERE id=job.id;
  RETURN jsonb_build_object('state','ready','recipient',destination);
END $$;

CREATE OR REPLACE FUNCTION public.fs_finish_buyer_opening(job_id uuid,lease_id uuid,receipt text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.buyer_opening_delivery SET provider_id=receipt,lease=NULL,
    state=CASE WHEN receipt IS NOT NULL THEN 'accepted' WHEN attempts>=3 THEN 'held' ELSE 'pending' END,
    finished_at=CASE WHEN receipt IS NOT NULL OR attempts>=3 THEN now() END,
    due_at=now()+interval '5 minutes'
    WHERE id=job_id AND state='leased' AND lease=lease_id AND prepared_at IS NOT NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.fs_claim_buyer_opening(text),
  public.fs_prepare_buyer_opening(uuid,uuid,text,text,text),public.fs_finish_buyer_opening(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_claim_buyer_opening(text),
  public.fs_prepare_buyer_opening(uuid,uuid,text,text,text),public.fs_finish_buyer_opening(uuid,uuid,text)
  TO service_role;

-- Both the original signup link and the opening message keep working after
-- the sending flag, campaign approval or signing key is retired.
CREATE OR REPLACE FUNCTION public.fs_buyer_unsubscribe(proof text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE fingerprint text;
BEGIN
  SELECT email_hash INTO fingerprint FROM public.buyer_alert_requests WHERE unsubscribe_hash=proof;
  IF NOT FOUND THEN
    SELECT email_hash INTO fingerprint FROM public.buyer_opening_delivery WHERE unsubscribe_hash=proof;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  UPDATE public.buyer_alerts SET email=NULL,suppressed_at=now(),suppression_reason='unsubscribe'
    WHERE email_hash=fingerprint AND suppressed_at IS NULL;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.fs_buyer_unsubscribe(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_buyer_unsubscribe(text) TO service_role;
COMMIT;
