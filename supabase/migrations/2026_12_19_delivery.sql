-- Requires launch control and buyer alerts. No backfill or network calls.
BEGIN;

-- Only a database operator may record evidence from an approved opt-in or
-- reconcile a withdrawal. Changing the account mailbox invalidates consent.
CREATE TABLE IF NOT EXISTS public.email_permissions (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  programme text NOT NULL CHECK (programme IN ('onboarding','saved_search')),
  email_hash text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  consent_version text NOT NULL CHECK (consent_version=programme||'-v1'),
  evidence_ref text NOT NULL CHECK (length(btrim(evidence_ref)) BETWEEN 8 AND 120),
  consented_at timestamptz NOT NULL,
  withdrawn_at timestamptz CHECK (withdrawn_at >= consented_at),
  PRIMARY KEY (user_id,programme,consented_at)
);
CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email_hash text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  scope text NOT NULL CHECK (scope IN ('all','promotions','onboarding','saved_search')),
  reason text NOT NULL CHECK (reason IN ('unsubscribe','manual','bounce','complaint')),
  suppressed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(email_hash,scope)
);
ALTER TABLE public.email_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_permissions,public.email_suppressions FROM PUBLIC,anon,authenticated,service_role;

-- Apply mailbox-level holds to direct notifications as well as cron jobs.
-- Buyer-only withdrawal remains independent of transactional seller notices.
CREATE OR REPLACE FUNCTION public.fs_mailbox_allowed(address text, programme text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH recipient AS (
    SELECT encode(sha256(convert_to(lower(btrim(address)),'UTF8')),'hex') AS fingerprint
  )
  SELECT address IS NOT NULL AND programme IN ('transactional','launch','listing','onboarding','saved_search')
    AND NOT EXISTS (SELECT FROM public.email_suppressions s WHERE s.email_hash=r.fingerprint
      AND (s.scope='all' OR (programme IN ('onboarding','saved_search') AND s.scope IN ('promotions',programme))))
    AND NOT EXISTS (SELECT FROM public.buyer_alerts b WHERE b.email_hash=r.fingerprint
      AND b.suppression_reason IN ('bounce','complaint'))
  FROM recipient r
$$;
REVOKE ALL ON FUNCTION public.fs_mailbox_allowed(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_mailbox_allowed(text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.fs_delivery_recipient(owner_id uuid, programme text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH recipient AS (
    SELECT u.email,encode(sha256(convert_to(lower(btrim(u.email)),'UTF8')),'hex') AS fingerprint
    FROM auth.users u JOIN public.profiles p ON p.id=u.id
    WHERE u.id=owner_id AND u.email_confirmed_at IS NOT NULL AND p.suspended_at IS NULL
      AND u.email ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$'
      AND length(u.email)<=254 AND programme IN ('launch','listing','onboarding','saved_search')
      AND EXISTS (SELECT FROM public.market_release WHERE singleton AND
        (is_open OR (programme='launch' AND first_opened_at IS NULL)))
  )
  SELECT r.email FROM recipient r
  WHERE public.fs_mailbox_allowed(r.email,programme)
    AND (programme IN ('launch','listing') OR (
      SELECT c.email_hash=r.fingerprint AND c.withdrawn_at IS NULL
      FROM public.email_permissions c WHERE c.user_id=owner_id AND c.programme=$2 AND c.consented_at<=now()
      ORDER BY c.consented_at DESC LIMIT 1
    ))
$$;
REVOKE ALL ON FUNCTION public.fs_delivery_recipient(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_delivery_recipient(uuid,text) TO service_role;

-- Check eligibility before the limit to avoid starving opted-in recipients.
-- A no-match check advances the scan, never the last successful send.
ALTER TABLE public.saved_searches ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;
CREATE OR REPLACE FUNCTION public.fs_optional_email_batch(programme text)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH onboarding AS (
    SELECT p.id,p.onboarding_step_sent,
      CASE WHEN p.created_at>now()-interval '7 days' THEN 'day2' ELSE 'day7' END AS step
    FROM public.fs_onboarding p
    WHERE programme='onboarding' AND p.created_at<=now()-interval '2 days'
      AND p.created_at>now()-interval '14 days'
      AND NOT EXISTS (SELECT FROM public.launch_reservations r WHERE r.user_id=p.id AND r.stage<>'draft')
  ), candidates AS (
    SELECT id,jsonb_build_object('id',id,'user_id',id,'step',step) AS payload
    FROM onboarding WHERE onboarding_step_sent IS DISTINCT FROM step
      AND onboarding_step_sent IS DISTINCT FROM 'day7'
      AND public.fs_delivery_recipient(id,programme) IS NOT NULL
    UNION ALL
    SELECT s.id,jsonb_build_object('id',s.id,'user_id',s.user_id,'name',s.name,
      'filters',s.filters,'frequency',s.frequency,'last_sent_at',s.last_sent_at)
    FROM public.saved_searches s WHERE programme='saved_search'
      AND (s.frequency='daily' OR (s.frequency='weekly' AND extract(isodow FROM now() AT TIME ZONE 'UTC')=1))
      AND (s.last_sent_at IS NULL OR s.last_sent_at<date_trunc('day',now(),'UTC'))
      AND (s.last_checked_at IS NULL OR s.last_checked_at<date_trunc('day',now(),'UTC'))
      AND public.fs_delivery_recipient(s.user_id,programme) IS NOT NULL
  )
  SELECT payload FROM candidates ORDER BY id LIMIT 32
$$;
REVOKE ALL ON FUNCTION public.fs_optional_email_batch(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_optional_email_batch(text) TO service_role;

-- Filter suppressed owners before bounding the reminder batch. Include old
-- expiry notices too, so the worker can discard superseded events.
CREATE OR REPLACE FUNCTION public.fs_listing_email_batch()
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH reminders AS (
    SELECT a.id,a.user_id,a.title,a.expires_at FROM public.aircraft a
    WHERE a.status='active' AND a.expires_at>now() AND a.expires_at<=now()+interval '7 days'
      AND a.renewal_reminder_sent_at IS NULL AND public.fs_delivery_recipient(a.user_id,'listing') IS NOT NULL
    ORDER BY a.expires_at,a.id LIMIT 16
  ), notices AS (
    SELECT n.id,n.expired_at,a.user_id,a.title,a.status,a.expires_at FROM public.expiry_notices n
      JOIN public.aircraft a ON a.id=n.aircraft_id
    WHERE public.fs_market_open()
    ORDER BY n.expired_at,n.id LIMIT 16
  )
  SELECT to_jsonb(r) FROM reminders r UNION ALL SELECT to_jsonb(n) FROM notices n
$$;
REVOKE ALL ON FUNCTION public.fs_listing_email_batch() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_listing_email_batch() TO service_role;

-- Transactional outbox. No payload, review notes or clear-text addresses.
CREATE TABLE IF NOT EXISTS public.launch_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item uuid NOT NULL REFERENCES public.launch_reservations(id) ON DELETE CASCADE,
  history_id bigint UNIQUE REFERENCES public.launch_history(id),
  event text NOT NULL CHECK (event IN ('submitted','approved','rejected','reconfirm','transferred')),
  email_hash text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  lease uuid,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','accepted','skipped','held')),
  provider_id text UNIQUE CHECK (provider_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  finished_at timestamptz,
  CHECK ((event='transferred')=(history_id IS NULL)),
  CHECK ((state='leased')=(lease IS NOT NULL)),
  CHECK ((state='accepted')=(provider_id IS NOT NULL)),
  CHECK ((state IN ('accepted','skipped','held'))=(finished_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS fs_one_launch_publication ON public.launch_delivery(item) WHERE event='transferred';
CREATE INDEX IF NOT EXISTS fs_due_launch_mail ON public.launch_delivery(due_at,id) WHERE state IN ('pending','leased');
CREATE INDEX IF NOT EXISTS fs_launch_history_by_item ON public.launch_history(item,id DESC);
ALTER TABLE public.launch_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_delivery FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fs_queue_launch_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; reservation uuid; source_id bigint;
BEGIN
  IF TG_TABLE_NAME='launch_history' THEN
    kind:=NEW.event; reservation:=NEW.item; source_id:=NEW.id;
  ELSE
    -- A legacy transfer to pending moderation is not a publication.
    IF NOT EXISTS (SELECT FROM public.aircraft a WHERE a.id=NEW.id AND a.user_id=NEW.user_id
      AND a.status='active') THEN RETURN NEW; END IF;
    kind:='transferred'; reservation:=NEW.id;
  END IF;
  INSERT INTO public.launch_delivery(item,history_id,event,email_hash)
    SELECT r.id,source_id,kind,encode(sha256(convert_to(lower(btrim(u.email)),'UTF8')),'hex')
    FROM public.launch_reservations r JOIN auth.users u ON u.id=r.user_id
    WHERE r.id=reservation AND NOT r.is_test AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
    ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_queue_launch_delivery() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_launch_history_mail ON public.launch_history;
CREATE TRIGGER fs_launch_history_mail AFTER INSERT ON public.launch_history
  FOR EACH ROW WHEN (NEW.event IN ('submitted','approved','rejected','reconfirm'))
  EXECUTE FUNCTION public.fs_queue_launch_delivery();
DROP TRIGGER IF EXISTS fs_launch_publication_mail ON public.launch_reservations;
CREATE TRIGGER fs_launch_publication_mail AFTER UPDATE OF stage ON public.launch_reservations
  FOR EACH ROW WHEN (NEW.stage='transferred' AND OLD.stage='reserved')
  EXECUTE FUNCTION public.fs_queue_launch_delivery();

-- An operator initiates a bounded revalidation wave when the actual launch
-- window is known. No periodic reminders while the marketplace is waiting.
CREATE OR REPLACE FUNCTION public.fs_request_reconfirmation(actor uuid, decision_ref text)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE n integer;
BEGIN
  IF coalesce(length(btrim(decision_ref)),0) NOT BETWEEN 8 AND 120
    OR NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL)
    THEN RAISE EXCEPTION 'decision_required'; END IF;
  LOCK TABLE public.launch_reservations IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL)
    THEN RAISE EXCEPTION 'intake_closed'; END IF;
  INSERT INTO public.launch_history(item,actor,event)
    SELECT q.id,actor,'reconfirm' FROM public.fs_intake_quality q
    WHERE q.outcome='reconfirm' AND public.fs_delivery_recipient(q.user_id,'launch') IS NOT NULL
      AND NOT EXISTS (SELECT FROM public.launch_history h WHERE h.item=q.id
        AND h.event='reconfirm' AND h.occurred_at>=now()-interval '48 hours')
    ORDER BY q.id LIMIT 250;
  GET DIAGNOSTICS n=ROW_COUNT;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,after)
    VALUES(actor,'launch.reconfirm','market_release',actor,
      jsonb_build_object('decision',btrim(decision_ref),'queued',n));
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.fs_request_reconfirmation(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Claim one message immediately before dispatch. A concurrent worker can
-- never claim the same lease. Stale work is consumed within the same cap.
CREATE OR REPLACE FUNCTION public.fs_claim_launch_delivery()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.launch_delivery; destination text;
BEGIN
  IF NOT EXISTS (SELECT FROM public.market_release WHERE singleton AND (is_open OR first_opened_at IS NULL))
    THEN RETURN NULL; END IF;
  SELECT * INTO job FROM public.launch_delivery
    WHERE state IN ('pending','leased') AND due_at<=now()
    ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Resolve uncertain outcomes manually before the provider deduplication
  -- window expires. Never replay a stale backlog after enabling delivery.
  IF job.attempts>=4 OR job.first_attempt_at<=now()-interval '20 hours'
    OR job.created_at<=now()-interval '48 hours' THEN
    UPDATE public.launch_delivery SET state='held',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','held');
  END IF;
  SELECT public.fs_delivery_recipient(r.user_id,'launch') INTO destination
  FROM public.launch_reservations r
  WHERE r.id=job.item AND NOT r.is_test AND r.free_listing
    AND NOT EXISTS (SELECT FROM public.launch_history h WHERE h.item=r.id AND h.id>job.history_id
      AND h.event IN ('submitted','approved','rejected','reconfirm'))
    AND CASE job.event
      WHEN 'transferred' THEN r.stage='transferred' AND r.review_state='approved' AND r.authentic
        AND public.fs_market_open() AND EXISTS (SELECT FROM public.aircraft a
          WHERE a.id=r.id AND a.user_id=r.user_id AND a.status='active' AND a.expires_at>now())
      WHEN 'submitted' THEN r.stage='reserved' AND r.review_state='pending'
      WHEN 'rejected' THEN r.stage='reserved' AND r.review_state='rejected'
      ELSE r.stage='reserved' AND r.review_state='approved' AND r.authentic
        AND r.reviewed_at BETWEEN now()-interval '30 days' AND now()
        AND EXISTS (SELECT FROM public.profiles p WHERE p.id=r.reviewed_by AND p.role='admin'
          AND p.id<>r.user_id AND p.suspended_at IS NULL)
        AND (job.event='approved' OR (NOT public.fs_market_open()
          AND (r.confirmed_at IS NULL OR r.confirmed_at<now()-interval '48 hours')))
    END;
  IF destination IS NULL OR encode(sha256(convert_to(lower(btrim(destination)),'UTF8')),'hex')<>job.email_hash THEN
    UPDATE public.launch_delivery SET state='skipped',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','skipped');
  END IF;
  UPDATE public.launch_delivery SET lease=gen_random_uuid(),state='leased',attempts=attempts+1,
    first_attempt_at=coalesce(first_attempt_at,now()),due_at=now()+interval '5 minutes'
    WHERE id=job.id RETURNING * INTO job;
  RETURN jsonb_build_object('state','leased','id',job.id,'lease',job.lease,'item',job.item,
    'event',job.event,'recipient',destination);
END $$;

CREATE OR REPLACE FUNCTION public.fs_finish_launch_delivery(job_id uuid, lease_id uuid, receipt text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.launch_delivery
  SET lease=NULL,provider_id=receipt,
    state=CASE WHEN receipt IS NOT NULL THEN 'accepted' WHEN attempts>=4 THEN 'held' ELSE 'pending' END,
    finished_at=CASE WHEN receipt IS NOT NULL OR attempts>=4 THEN now() END,
    due_at=now()+CASE attempts WHEN 1 THEN interval '5 minutes' WHEN 2 THEN interval '20 minutes' ELSE interval '80 minutes' END
  WHERE id=job_id AND state='leased' AND lease=lease_id;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.fs_claim_launch_delivery(),public.fs_finish_launch_delivery(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_claim_launch_delivery(),public.fs_finish_launch_delivery(uuid,uuid,text)
  TO service_role;
COMMIT;
