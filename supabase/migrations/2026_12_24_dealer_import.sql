-- Preserve the dealership checked at preview across an atomic import.
BEGIN;
CREATE OR REPLACE FUNCTION public.fs_aircraft_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  owner_found      boolean := false;
  owner_dealer_id  uuid;
  owner_suspended  timestamptz;
  owner_abn_at     timestamptz;
  owner_type       text;
  owner_role       text;
BEGIN
  -- A dealer can lose its verified link between preview and insert. Lock
  -- the matching profile until the entire statement commits. An invalid
  -- row aborts all selected rows, including any inserted earlier in the CSV.
  -- The CSV flag can only restrict. Normal ownership checks still run below.
  IF NEW.specs->>'bulk_authority' = 'true' AND NOT public.fs_is_privileged() THEN
    PERFORM 1 FROM public.profiles p
      WHERE p.id=auth.uid() AND p.id=NEW.user_id AND p.dealer_id=NEW.dealer_id
        AND p.suspended_at IS NULL AND p.account_type='business'
        AND (p.role='dealer' OR p.is_dealer) AND p.abn_verified_at IS NOT NULL
        AND nullif(btrim(p.abn),'') IS NOT NULL AND lower(p.abn_status)='active'
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'dealer_changed' USING ERRCODE='FS409';
    END IF;
    IF NEW.specs->'photos_pending' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'dealer_photo_draft_required' USING ERRCODE='42501';
    END IF;
  END IF;
  IF NEW.user_id IS NOT NULL THEN
    SELECT true, p.dealer_id, p.suspended_at, p.abn_verified_at, p.account_type, p.role
      INTO owner_found, owner_dealer_id, owner_suspended, owner_abn_at, owner_type, owner_role
      FROM public.profiles p
     WHERE p.id = NEW.user_id;
  END IF;

  NEW.seller_abn_verified := (owner_abn_at IS NOT NULL);

  IF public.fs_is_privileged() THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL OR NEW.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'aircraft: a listing can only be created for your own account'
      USING ERRCODE = '42501';
  END IF;
  IF NOT COALESCE(owner_found, false) THEN
    RAISE EXCEPTION 'aircraft: finish setting up your account before listing'
      USING ERRCODE = '42501';
  END IF;
  IF owner_suspended IS NOT NULL THEN
    RAISE EXCEPTION 'aircraft: this account is suspended'
      USING ERRCODE = '42501';
  END IF;
  -- Same rule the sell form applies: a business account lists only after its
  -- ABN has been checked.
  IF owner_type = 'business' AND owner_abn_at IS NULL AND owner_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'aircraft: verify your ABN before listing as a business'
      USING ERRCODE = '42501';
  END IF;

  NEW.status                   := 'pending';
  NEW.featured                 := false;
  NEW.rejection_reason         := NULL;
  NEW.view_count               := 0;
  NEW.dealer_id                := owner_dealer_id;
  NEW.expires_at               := now() + INTERVAL '60 days';
  NEW.renewal_reminder_sent_at := NULL;
  NEW.created_at               := now();
  NEW.updated_at               := now();
  RETURN NEW;
END;
$$;
COMMIT;
