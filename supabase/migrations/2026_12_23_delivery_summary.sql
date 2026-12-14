-- Seller queue totals for a staff-initiated check. Never expose the queue itself.
BEGIN;
CREATE INDEX IF NOT EXISTS fs_launch_delivery_recent_outcomes ON public.launch_delivery(finished_at)
  WHERE state IN ('accepted','held');
CREATE OR REPLACE FUNCTION public.fs_launch_delivery_summary()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object(
    'queued', count(*) FILTER (WHERE state IN ('pending','leased')),
    'due', count(*) FILTER (WHERE state IN ('pending','leased') AND due_at<=now()),
    'overdue', count(*) FILTER (WHERE state IN ('pending','leased') AND due_at<=now()-interval '15 minutes'),
    'urgent', count(*) FILTER (WHERE state IN ('pending','leased') AND
      (first_attempt_at<=now()-interval '18 hours' OR created_at<=now()-interval '46 hours')),
    'accepted_24h', count(*) FILTER (WHERE state='accepted'),
    'held_24h', count(*) FILTER (WHERE state='held')
  ) FROM public.launch_delivery
  WHERE state IN ('pending','leased') OR
        (state IN ('accepted','held') AND finished_at>=now()-interval '24 hours');
$$;
REVOKE ALL ON FUNCTION public.fs_launch_delivery_summary() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_launch_delivery_summary() TO service_role;
COMMIT;
