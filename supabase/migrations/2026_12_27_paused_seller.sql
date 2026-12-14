-- Transferred submissions are immutable photo manifests. During a pause the
-- seller can finish the linked ad without editing or recreating that manifest.
BEGIN;
CREATE OR REPLACE VIEW public.fs_transfer_receipts WITH (security_barrier=true) AS
SELECT r.id,r.user_id,a.title,a.rego,
  CASE WHEN a.status='active' AND (a.expires_at IS NULL OR a.expires_at<=now()) THEN 'expired'
       ELSE a.status END AS listing_status,
  CASE WHEN NOT m.is_open AND m.first_opened_at IS NOT NULL AND a.status='active'
      AND a.expires_at>now() AND r.review_state='approved' AND r.authentic AND NOT r.is_test
    THEN encode(sha256(convert_to(jsonb_build_array(m.changed_at,r.reviewed_at,r.confirmed_at,a)::text,'UTF8')),'hex')
  END AS version,
  CASE WHEN NOT m.is_open AND m.first_opened_at IS NOT NULL AND a.status='active' AND a.expires_at>now()
    THEN r.id IN (SELECT q.id FROM public.fs_intake_quality q WHERE q.outcome IN ('eligible','reconfirm'))
    ELSE false END AS can_confirm
FROM public.launch_reservations r
JOIN public.aircraft a ON a.id=r.id AND a.user_id=r.user_id
CROSS JOIN public.market_release m
WHERE r.stage='transferred' AND m.singleton;
REVOKE ALL ON public.fs_transfer_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.fs_transfer_receipts TO service_role;

-- Older service clients can still call fs_intake_manage. Recheck the locked
-- marketplace ad on either path so a stale confirmation cannot be recorded.
CREATE OR REPLACE FUNCTION public.fs_guard_transfer_confirmation()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM FROM public.aircraft WHERE id=OLD.id AND user_id=OLD.user_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.fs_transfer_receipts
      WHERE id=OLD.id AND version IS NOT NULL AND can_confirm) THEN
    RAISE EXCEPTION 'reservation_conflict';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_guard_transfer_confirmation() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS fs_transfer_confirmation ON public.launch_reservations;
CREATE TRIGGER fs_transfer_confirmation BEFORE UPDATE OF confirmed_at ON public.launch_reservations
  FOR EACH ROW WHEN (OLD.stage='transferred' AND NEW.confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.fs_guard_transfer_confirmation();

CREATE OR REPLACE FUNCTION public.fs_paused_seller(item uuid,actor uuid,operation text,expected_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE outcome text;
BEGIN
  IF operation IS NULL OR operation NOT IN ('sold','withdraw','confirm') OR expected_version IS NULL THEN
    RAISE EXCEPTION 'reservation_conflict';
  END IF;
  -- Match fs_change_release lock order. Other sellers can update their own
  -- ads concurrently, but the market cannot reopen mid-operation.
  LOCK TABLE public.launch_reservations,public.aircraft IN ROW EXCLUSIVE MODE;
  PERFORM FROM public.profiles WHERE id=actor AND role<>'admin' AND suspended_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  PERFORM FROM public.launch_reservations r JOIN public.aircraft a ON a.id=r.id AND a.user_id=r.user_id
    WHERE r.id=item AND r.user_id=actor AND r.stage='transferred' FOR UPDATE OF r,a;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  PERFORM FROM public.fs_transfer_receipts
    WHERE id=item AND user_id=actor AND version=expected_version;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;

  IF operation='confirm' THEN
    PERFORM public.fs_launch_check_seller(actor);
    UPDATE public.launch_reservations SET confirmed_at=now() WHERE id=item;
    outcome:='approved';
  ELSE
    -- Preserve the approved photo manifest for owner access. The ad itself
    -- leaves the eligible set, and fs_publish_confirmed only inserts reserved ads.
    UPDATE public.aircraft SET status=CASE WHEN operation='sold' THEN 'sold' ELSE 'archived' END,
      featured=false WHERE id=item;
    UPDATE public.launch_reservations SET confirmed_at=NULL WHERE id=item;
    outcome:=CASE WHEN operation='sold' THEN 'sold' ELSE 'withdrawn' END;
  END IF;
  INSERT INTO public.launch_history(item,actor,event) VALUES(item,actor,'paused.'||operation);
  RETURN jsonb_build_object('id',item,'review_state',outcome);
END $$;
REVOKE ALL ON FUNCTION public.fs_paused_seller(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_paused_seller(uuid,uuid,text,text) TO service_role;
COMMIT;
