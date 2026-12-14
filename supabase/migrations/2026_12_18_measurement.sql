-- After launch control and buyer alerts. Operator only. No analytics endpoint,
-- CRM import, personal attributes, arbitrary labels or marketing permission.
BEGIN;
CREATE TABLE IF NOT EXISTS public.measurement_signups (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  intent text NOT NULL CHECK (intent IN ('buyer','private','business','unknown')),
  source text NOT NULL CHECK (source IN ('plane_sales','aus_flying','light_aircraft','aviation_trader',
    'aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral',
    'search','direct','unknown')),
  is_test boolean NOT NULL DEFAULT false
);
ALTER TABLE public.measurement_signups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.measurement_signups FROM PUBLIC,anon,authenticated,service_role;

-- This is untrusted self-description. Never use it for authorisation or
-- consent. A later login or user metadata edit must not rewrite a cohort.
CREATE OR REPLACE FUNCTION public.fs_measure_signup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  meta jsonb := NEW.raw_user_meta_data;
  kind text := 'unknown';
  channel text := 'unknown';
BEGIN
  IF meta->>'registration_intent'='seller' AND meta->>'account_type' IN ('private','business') THEN
    kind := meta->>'account_type';
    IF meta->>'launch_source_v1' IN ('plane_sales','aus_flying','light_aircraft','aviation_trader',
      'aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral','search','direct')
    THEN channel := meta->>'launch_source_v1'; END IF;
  ELSIF meta->>'registration_intent'='buyer' AND meta->>'account_type'='private' THEN
    kind := 'buyer';
  END IF;
  INSERT INTO public.measurement_signups(user_id,intent,source) VALUES(NEW.id,kind,channel);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- A reporting fault must not prevent account creation or log the payload.
  RAISE WARNING 'Signup measurement unavailable';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_measure_signup() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_measure_signup ON auth.users;
CREATE TRIGGER fs_measure_signup AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.fs_measure_signup();

-- Only the operator can designate an account for test use. Run before
-- fs_intake_event_trigger. Never rewrite an already submitted manifest.
CREATE OR REPLACE FUNCTION public.fs_flag_test_reservation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.stage<>'draft' THEN RETURN NEW; END IF;
  IF (TG_OP='UPDATE' AND OLD.is_test)
     OR EXISTS (SELECT FROM public.measurement_signups WHERE user_id=NEW.user_id AND is_test)
     OR EXISTS (SELECT FROM public.launch_reservations
                WHERE id=NEW.revision_of AND user_id=NEW.user_id AND is_test) THEN
    NEW.is_test := true;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_flag_test_reservation() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_flag_test_reservation ON public.launch_reservations;
CREATE TRIGGER fs_flag_test_reservation BEFORE INSERT OR UPDATE ON public.launch_reservations
  FOR EACH ROW EXECUTE FUNCTION public.fs_flag_test_reservation();

-- A single consistent read. Event dates cover the Brisbane calendar month.
-- All mutable measures are separately labelled at capture, never backdated.
CREATE OR REPLACE FUNCTION public.fs_measurement(month_start date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
  period_from timestamptz;
  period_to timestamptz;
  prior_from timestamptz;
  report jsonb;
BEGIN
  IF month_start IS NULL OR NOT isfinite(month_start) OR extract(day FROM month_start)<>1
      OR month_start > (now() AT TIME ZONE 'Australia/Brisbane')::date THEN
    RAISE EXCEPTION 'Use the first day of a current or past Brisbane month';
  END IF;
  period_from := month_start::timestamp AT TIME ZONE 'Australia/Brisbane';
  period_to := (month_start + interval '1 month') AT TIME ZONE 'Australia/Brisbane';
  prior_from := (month_start - interval '1 month') AT TIME ZONE 'Australia/Brisbane';

  WITH RECURSIVE accounts AS (
    SELECT p.id,p.created_at,coalesce(s.intent,'unknown') AS intent,coalesce(s.source,'unknown') AS source,
      u.email_confirmed_at<=now() AND u.email IS NOT NULL AND p.suspended_at IS NULL AND
      (CASE WHEN p.account_type='business' OR p.is_dealer OR p.pending_dealer OR p.dealer_id IS NOT NULL
              OR p.role='dealer' OR s.intent='business'
        THEN p.abn_verified_at<=now() AND nullif(trim(p.abn),'') IS NOT NULL AND lower(p.abn_status)='active'
        ELSE true END) AS verified
    FROM public.profiles p JOIN auth.users u ON u.id=p.id
    LEFT JOIN public.measurement_signups s ON s.user_id=p.id
    WHERE p.role IS DISTINCT FROM 'admin' AND s.is_test IS NOT TRUE
  ), registrations AS (
    SELECT *,intent IN ('private','business') AS seller FROM accounts
    WHERE created_at>=period_from AND created_at<period_to AND created_at<=now()
  ), alerts AS (
    SELECT r.source FROM public.buyer_alert_requests r JOIN public.buyer_alerts b USING(email_hash)
    WHERE NOT b.is_test AND r.confirmed_at>=period_from AND r.confirmed_at<period_to AND r.confirmed_at<=now()
  ), intake AS (
    SELECT r.id,r.user_id,r.revision_of,r.created_at,r.submitted_at,r.review_state,r.stage
    FROM public.launch_reservations r JOIN accounts a ON a.id=r.user_id WHERE NOT r.is_test
  ), releases AS (
    SELECT is_open FROM public.market_release WHERE singleton
  ), market AS (
    SELECT a.id,a.user_id,a.created_at,
      (SELECT is_open FROM releases) AND a.status='active' AND a.expires_at>now() AS active
    FROM public.aircraft a JOIN accounts p ON p.id=a.user_id
    WHERE NOT EXISTS (SELECT FROM public.launch_reservations r WHERE r.id=a.id AND r.is_test)
  ), lineage AS (
    -- Replacements are part of one intake. Publication keeps the same UUID.
    SELECT id,user_id,id AS root FROM intake WHERE revision_of IS NULL
    UNION ALL
    SELECT r.id,r.user_id,l.root FROM intake r JOIN lineage l ON l.id=r.revision_of AND l.user_id=r.user_id
  ), items AS (
    SELECT * FROM lineage
    UNION ALL
    SELECT id,user_id,id FROM market m WHERE NOT EXISTS (SELECT FROM public.launch_reservations r WHERE r.id=m.id)
  ), starts AS (
    SELECT (submitted_at>=created_at AND submitted_at<period_to AND submitted_at<=now()) IS TRUE AS completed
    FROM intake WHERE revision_of IS NULL AND created_at>=period_from AND created_at<period_to AND created_at<=now()
  ), reviews AS (
    SELECT item,occurred_at,event='approved' AS approved FROM public.launch_history
    WHERE event IN ('approved','rejected')
    UNION ALL
    SELECT target_id,created_at,action='listing.approve' FROM public.admin_audit
    WHERE target_type='aircraft' AND action IN ('listing.approve','listing.reject')
  ), decisions AS (
    SELECT i.root,i.user_id,min(r.occurred_at) AS first_review,
      min(r.occurred_at) FILTER (WHERE r.approved) AS first_approval,
      min(r.occurred_at) FILTER (WHERE NOT r.approved) AS first_rejection
    FROM items i JOIN reviews r ON r.item=i.id WHERE r.occurred_at<=now() GROUP BY i.root,i.user_id
  ), approvals AS (
    SELECT d.*,a.source,min(d.first_approval) OVER (PARTITION BY d.user_id) AS seller_first
    FROM decisions d JOIN accounts a ON a.id=d.user_id
  ), monthly_approvals AS (
    SELECT * FROM approvals WHERE first_approval>=period_from AND first_approval<period_to
  ), monthly_reviews AS (
    SELECT * FROM decisions WHERE first_review>=period_from AND first_review<period_to
  ), channels AS (
    SELECT source,count(*) FILTER (WHERE metric='signup') AS signups,
      count(*) FILTER (WHERE metric='approval') AS approvals,
      count(*) FILTER (WHERE metric='alert') AS alerts
    FROM (
      SELECT source,'signup' AS metric FROM registrations WHERE seller
      UNION ALL SELECT source,'approval' FROM monthly_approvals
      UNION ALL SELECT source,'alert' FROM alerts
    ) events GROUP BY source
  ), active_sellers AS (
    SELECT user_id FROM market WHERE active
    UNION SELECT user_id FROM intake WHERE stage='reserved' AND review_state='approved'
  ), prior_sellers AS (
    SELECT DISTINCT user_id FROM approvals WHERE first_approval>=prior_from AND first_approval<period_from
  ), inbox AS (
    SELECT m.active,e.status FROM public.enquiries e JOIN market m ON m.id=e.aircraft_id
    WHERE e.type='enquiry' AND e.status IS DISTINCT FROM 'spam'
      AND e.created_at>=period_from AND e.created_at<period_to AND e.created_at<=now()
  )
  SELECT jsonb_build_object(
    'classification','unverified_extract',
    'month_start',month_start,'timezone','Australia/Brisbane','month_closed',period_to<=now(),
    'captured_at',now(),
    'month',jsonb_build_object(
      'seller_registrations',(SELECT count(*) FROM registrations WHERE seller),
      'dealer_registrations',(SELECT count(*) FROM registrations WHERE intent='business'),
      'buyer_registrations',(SELECT count(*) FROM registrations WHERE intent='buyer'),
      'unknown_registrations',(SELECT count(*) FROM registrations WHERE intent='unknown'),
      'buyer_alert_confirmations',(SELECT count(*) FROM alerts),
      'intake_starts',(SELECT count(*) FROM starts),
      'starts_submitted',(SELECT count(*) FROM starts WHERE completed),
      'intake_completion_rate',(SELECT round(avg(completed::int),4) FROM starts),
      'marketplace_creations',(SELECT count(*) FROM market m WHERE m.created_at>=period_from
        AND m.created_at<period_to AND m.created_at<=now() AND NOT EXISTS (SELECT FROM intake i WHERE i.id=m.id)),
      'first_approvals',(SELECT count(*) FROM monthly_approvals),
      'first_approved_sellers',(SELECT count(DISTINCT user_id) FROM monthly_approvals WHERE seller_first>=period_from),
      'first_reviews',(SELECT count(*) FROM monthly_reviews),
      'first_review_passes',(SELECT count(*) FROM monthly_reviews
        WHERE first_approval=first_review AND first_rejection IS DISTINCT FROM first_review)
    ),
    'by_source',coalesce((SELECT jsonb_object_agg(source,jsonb_build_object(
      'seller_registrations',signups,'first_approvals',approvals,'buyer_alert_confirmations',alerts)) FROM channels),'{}'),
    'at_capture',jsonb_build_object(
      'market_open',(SELECT is_open FROM releases),
      'verified_month_sellers',(SELECT count(*) FROM registrations WHERE seller AND verified),
      'private_approved',(SELECT count(*) FROM intake WHERE stage='reserved' AND review_state='approved'),
      'active_public',(SELECT count(*) FROM market WHERE active),
      'eligible_aircraft',progress.qualifying_aircraft,'eligible_sellers',progress.qualifying_sellers,
      'remaining_to_100',greatest(100-progress.qualifying_aircraft,0),
      'pipeline',progress.in_pipeline,'conflicts',progress.conflicts,
      'awaiting_review',progress.awaiting_review,'awaiting_confirmation',progress.awaiting_confirmation,
      'prior_month_approved_sellers',(SELECT count(*) FROM prior_sellers),
      'of_those_active',(SELECT count(*) FROM prior_sellers JOIN active_sellers USING(user_id)),
      'month_nonspam_inbox',(SELECT count(*) FROM inbox),
      'of_those_marked_qualified',(SELECT count(*) FROM inbox WHERE status='qualified'),
      'month_inbox_on_active_public',(SELECT count(*) FROM inbox WHERE active),
      'month_inbox_per_active_public',round((SELECT count(*) FROM inbox WHERE active)::numeric /
        nullif((SELECT count(*) FROM market WHERE active),0),4)
    )
  ) INTO report FROM public.fs_intake_progress progress;
  RETURN report;
END $$;
REVOKE ALL ON FUNCTION public.fs_measurement(date) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
