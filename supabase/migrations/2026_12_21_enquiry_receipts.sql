-- A retry is scoped to one unchanged form and caller for 24 hours. Keep no
-- additional contact details, buyer IDs, messages or raw request IDs.
BEGIN;
CREATE TABLE IF NOT EXISTS public.enquiry_receipts (
  request_hash bytea PRIMARY KEY,
  submission_hash bytea NOT NULL,
  enquiry_id uuid NOT NULL UNIQUE REFERENCES public.enquiries(id)
    ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
);
CREATE INDEX IF NOT EXISTS enquiry_receipts_expiry ON public.enquiry_receipts(expires_at);
ALTER TABLE public.enquiry_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.enquiry_receipts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fs_submit_enquiry(
  request_id uuid, aircraft uuid, seller uuid, buyer uuid,
  sender_name text, sender_email text, sender_phone text, body_text text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  receipt uuid := gen_random_uuid();
  lookup_hash bytea := sha256(uuid_send(request_id));
  -- The random request ID also salts the payload digest. Never use a
  -- deterministic hash of a mailbox or message as a lookup key.
  binding bytea := sha256(uuid_send(request_id) || convert_to(
    jsonb_build_array(aircraft,seller,buyer,sender_name,sender_email,sender_phone,body_text)::text, 'UTF8'));
BEGIN
  IF request_id IS NULL OR aircraft IS NULL OR seller IS NULL OR seller = buyer THEN
    RAISE EXCEPTION 'submission_denied';
  END IF;

  -- Expire in small indexed batches without blocking concurrent requests.
  DELETE FROM public.enquiry_receipts WHERE request_hash IN (
    SELECT r.request_hash FROM public.enquiry_receipts r WHERE r.expires_at <= now()
    ORDER BY r.expires_at LIMIT 32 FOR UPDATE SKIP LOCKED
  );

  -- The unique claim waits for any competing transaction to finish. The
  -- deferred FK prevents a claim from committing without its inbox entry.
  INSERT INTO public.enquiry_receipts(request_hash, submission_hash, enquiry_id)
    VALUES (lookup_hash, binding, receipt) ON CONFLICT (request_hash) DO NOTHING;
  IF NOT FOUND THEN
    SELECT r.enquiry_id INTO receipt FROM public.enquiry_receipts r
      WHERE r.request_hash=lookup_hash AND r.submission_hash=binding AND r.expires_at > now()
      FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_conflict'; END IF;
    RETURN jsonb_build_object('id',receipt,'created',false);
  END IF;

  -- The existing fs_guard_submission trigger verifies availability and
  -- locks the current listing. Confirm its owner before notifying anyone.
  INSERT INTO public.enquiries(id,aircraft_id,type,name,email,phone,message,status)
    VALUES (receipt,aircraft,'enquiry',sender_name,sender_email,sender_phone,body_text,'new');
  INSERT INTO public.notifications(user_id,type,title,body,link)
    SELECT a.user_id,'enquiry.received','New enquiry on ' || a.title,
           'Open your dashboard to reply.','/dashboard?tab=enquiries'
    FROM public.aircraft a WHERE a.id=aircraft AND a.user_id=seller;
  IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
  RETURN jsonb_build_object('id',receipt,'created',true);
END $$;
REVOKE ALL ON FUNCTION public.fs_submit_enquiry(uuid,uuid,uuid,uuid,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fs_submit_enquiry(uuid,uuid,uuid,uuid,text,text,text,text)
  TO service_role;
COMMIT;
