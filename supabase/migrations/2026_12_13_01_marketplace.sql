BEGIN;
-- Older projects stored whole hours. Do the rewrite only once.
DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
    AND table_name='aircraft' AND column_name IN ('ttaf','eng_hours','eng_tbo') AND data_type <> 'numeric') THEN
    ALTER TABLE public.aircraft ALTER COLUMN ttaf TYPE numeric,
      ALTER COLUMN eng_hours TYPE numeric, ALTER COLUMN eng_tbo TYPE numeric;
  END IF;
END $$;
ALTER TABLE public.aircraft DROP CONSTRAINT IF EXISTS aircraft_status_check;
ALTER TABLE public.aircraft ADD CONSTRAINT aircraft_status_check
  CHECK (status IN ('pending','active','sold','rejected','archived'));
UPDATE public.aircraft SET status='rejected'
  WHERE status='pending' AND nullif(btrim(rejection_reason),'') IS NOT NULL;
ALTER TABLE public.aircraft DROP CONSTRAINT IF EXISTS aircraft_photos_ready;
ALTER TABLE public.aircraft ADD CONSTRAINT aircraft_photos_ready
  CHECK (status <> 'active' OR (specs->>'photos_pending') IS DISTINCT FROM 'true');

-- One transaction for moderation, the seller's inbox and the audit trail.
CREATE OR REPLACE FUNCTION public.fs_moderate_listing(actor uuid, item uuid, operation text, reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  old_item public.aircraft;
  updated public.aircraft;
  next_status text;
  heading text;
BEGIN
  SELECT * INTO STRICT old_item FROM public.aircraft WHERE id=item FOR UPDATE;
  IF old_item.specs->>'photos_pending'='true' THEN RAISE EXCEPTION 'photos_incomplete'; END IF;
  IF NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL)
    THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  IF operation='reject' AND nullif(btrim(reason),'') IS NULL THEN RAISE EXCEPTION 'reason_required'; END IF;
  SELECT v.status, v.label INTO STRICT next_status, heading FROM (VALUES
    ('approve','active','Listing approved'), ('reject','rejected','Listing needs changes'),
    ('unpublish','pending','Listing taken offline'), ('sold','sold','Marked sold'),
    ('archive','archived','Listing archived'), ('restore','active','Listing restored'),
    ('feature',old_item.status,'Listing featured'), ('unfeature',old_item.status,'Feature removed')
  ) v(op,status,label) WHERE v.op=operation;
  IF (operation IN ('approve','reject') AND old_item.status <> 'pending')
    OR (operation IN ('unpublish','sold','feature') AND old_item.status <> 'active')
    OR (operation='restore' AND old_item.status NOT IN ('archived','sold'))
    OR (operation='archive' AND old_item.status='archived')
    THEN RAISE EXCEPTION 'invalid_transition'; END IF;
  IF next_status='active' AND EXISTS (SELECT FROM public.profiles WHERE id=old_item.user_id AND suspended_at IS NOT NULL)
    THEN RAISE EXCEPTION 'account_suspended'; END IF;
  UPDATE public.aircraft SET status=next_status, updated_at=now(),
    rejection_reason=CASE WHEN operation='reject' THEN btrim(reason) WHEN operation IN ('feature','unfeature') THEN rejection_reason END,
    featured=CASE WHEN operation='feature' THEN true WHEN operation='unfeature' OR next_status<>'active' THEN false ELSE featured END,
    expires_at=CASE WHEN operation IN ('approve','restore') THEN now()+interval '60 days' ELSE expires_at END,
    renewal_reminder_sent_at=CASE WHEN operation IN ('approve','restore') THEN NULL ELSE renewal_reminder_sent_at END
    WHERE id=item RETURNING * INTO updated;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,before,after)
    VALUES(actor,'listing.'||operation,'aircraft',item,
      jsonb_build_object('status',old_item.status,'featured',old_item.featured),
      jsonb_build_object('status',updated.status,'featured',updated.featured,'reason',updated.rejection_reason));
  IF updated.user_id IS NOT NULL THEN
    INSERT INTO public.notifications(user_id,type,title,body,link) VALUES
      (updated.user_id, CASE operation WHEN 'approve' THEN 'listing.approved' WHEN 'reject' THEN 'listing.rejected' ELSE 'system' END,
       heading||' — '||updated.title,updated.rejection_reason,'/dashboard');
  END IF;
  RETURN jsonb_build_object('id',item,'status',updated.status,'featured',updated.featured,
     'title',updated.title,'user_id',updated.user_id,'rejection_reason',updated.rejection_reason);
END $$;
REVOKE ALL ON FUNCTION public.fs_moderate_listing(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_moderate_listing(uuid,uuid,text,text) TO service_role;
COMMIT;
