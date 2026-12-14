-- Staff timing information only. The existing release decision and
-- fs_intake_quality remain authoritative at the moment of opening.
BEGIN;
CREATE OR REPLACE VIEW public.fs_intake_windows WITH (security_barrier=true) AS
SELECT q.id, q.outcome,
  CASE WHEN q.outcome='eligible' THEN least(
    q.reviewed_at + interval '30 days', q.confirmed_at + interval '48 hours',
    CASE WHEN r.stage='transferred' THEN a.expires_at END
  ) END AS valid_until,
  encode(sha256(convert_to(jsonb_build_array(q.fingerprint,r.stage,r.review_state,
    r.authentic,q.outcome)::text,'UTF8')),'hex') AS review_version
FROM public.fs_intake_quality q
JOIN public.launch_reservations r USING(id)
LEFT JOIN public.aircraft a ON a.id=q.id AND r.stage='transferred';
REVOKE ALL ON public.fs_intake_windows FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.fs_intake_windows TO service_role;

-- One snapshot for counts, deadlines and the requested page. The 100th
-- longest remaining lifetime measures the time buffer at today's inventory.
-- Any new seller action or inventory change still requires revalidation.
CREATE OR REPLACE FUNCTION public.fs_intake_queue(state_filter text, page_number integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH windows AS MATERIALIZED (
  SELECT * FROM public.fs_intake_windows
), timing AS (
  SELECT now() AS checked_at, min(valid_until) AS first_expiry,
    (array_agg(valid_until ORDER BY valid_until DESC) FILTER(WHERE valid_until IS NOT NULL))[100] AS threshold_until,
    count(*) FILTER(WHERE valid_until<=now()+interval '24 hours') AS expiring_24h
  FROM windows
), matching AS MATERIALIZED (
  SELECT r.id,r.submitted_at,w.outcome,w.valid_until,w.review_version
    FROM public.launch_reservations r LEFT JOIN windows w USING(id)
    WHERE NOT r.is_test AND page_number BETWEEN 0 AND 100000
      AND (r.stage='reserved' OR (r.stage='transferred' AND r.review_state='approved'))
      AND CASE WHEN state_filter='expiring' THEN w.valid_until<=now()+interval '24 hours'
        ELSE state_filter IN ('approved','pending','sold','withdrawn','rejected') AND r.review_state=state_filter END
), selected AS (
  SELECT *, CASE WHEN state_filter='expiring' THEN valid_until END AS priority
  FROM matching ORDER BY priority,submitted_at,id
  LIMIT 20 OFFSET greatest(0,least(page_number,100000))*20
), page_rows AS (
  SELECT s.priority,r.submitted_at,r.id,jsonb_build_object(
    'id',r.id,'user_id',r.user_id,'stage',r.stage,'review_state',r.review_state,'details',r.details-'photo_hashes',
    'review_note',r.review_note,'confirmed_at',r.confirmed_at,'reviewed_at',r.reviewed_at,
    'photo_count',r.photo_count,'submitted_at',r.submitted_at,'valid_until',s.valid_until,
    'review_version',s.review_version,'outcome',coalesce(s.outcome,r.review_state),
    'business',CASE WHEN b.id IS NOT NULL THEN to_jsonb(b)-'id' END
  ) AS item
  FROM selected s JOIN public.launch_reservations r ON r.id=s.id
    LEFT JOIN public.fs_intake_business b ON b.id=s.id
)
SELECT jsonb_build_object('progress',to_jsonb(p)||to_jsonb(t),
  'count',(SELECT count(*) FROM matching),
  'items',coalesce((SELECT jsonb_agg(item ORDER BY priority,submitted_at,id) FROM page_rows),'[]'::jsonb))
FROM public.fs_intake_progress p CROSS JOIN timing t
$$;

-- Lock the same row used by the existing decision function. A stale tab
-- must not erase a newer review or a seller's latest confirmation.
CREATE OR REPLACE FUNCTION public.fs_review_current(item uuid, actor uuid, expected_version text,
    decision text, note text, attest boolean, renew boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  r public.launch_reservations;
  current_window public.fs_intake_windows;
BEGIN
  SELECT * INTO r FROM public.launch_reservations WHERE id=item FOR UPDATE;
  IF NOT FOUND OR r.is_test OR expected_version IS NULL THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  SELECT * INTO current_window FROM public.fs_intake_windows WHERE id=item;
  IF NOT FOUND OR expected_version IS DISTINCT FROM current_window.review_version THEN
    RAISE EXCEPTION 'reservation_conflict';
  END IF;
  IF decision='approved' AND current_window.outcome<>'review_required' AND NOT (
    renew IS TRUE AND r.stage='reserved' AND r.review_state='approved' AND
    current_window.outcome IN ('eligible','reconfirm') AND r.reviewed_at IS NOT NULL AND
    r.reviewed_at + interval '30 days' <= now()+interval '24 hours'
  ) THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  RETURN public.fs_intake_review(item,actor,decision,note,attest);
END $$;

REVOKE ALL ON FUNCTION public.fs_intake_queue(text,integer),public.fs_review_current(uuid,uuid,text,text,text,boolean,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_intake_queue(text,integer),public.fs_review_current(uuid,uuid,text,text,text,boolean,boolean)
  TO service_role;
COMMIT;
