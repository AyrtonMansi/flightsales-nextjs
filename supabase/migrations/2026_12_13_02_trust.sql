BEGIN;
CREATE OR REPLACE FUNCTION public.fs_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce((SELECT auth.jwt()->>'aal')='aal2',false) AND EXISTS
    (SELECT FROM public.profiles WHERE id=(SELECT auth.uid()) AND role='admin' AND suspended_at IS NULL);
$$;
DROP POLICY IF EXISTS "Admins manage affiliates" ON public.affiliates;
DROP POLICY IF EXISTS "Admins update dealer apps" ON public.dealer_applications;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.affiliates TO service_role;
DROP POLICY IF EXISTS "Users see own dealer app" ON public.dealer_applications;
CREATE POLICY "Users see own dealer app" ON public.dealer_applications FOR SELECT TO authenticated
  USING (user_id=(SELECT auth.uid()) OR (SELECT public.fs_is_admin()));
DROP POLICY IF EXISTS "Users see own affiliate leads" ON public.affiliate_leads;
CREATE POLICY "Users see own affiliate leads" ON public.affiliate_leads FOR SELECT TO authenticated
  USING (user_id=(SELECT auth.uid()) OR (SELECT public.fs_is_admin()));
DROP POLICY IF EXISTS "Admins see audit log" ON public.admin_audit;
CREATE POLICY "Admins see audit log" ON public.admin_audit FOR SELECT TO authenticated
  USING ((SELECT public.fs_is_admin()));
DROP POLICY IF EXISTS "Admins see email log" ON public.email_log;
CREATE POLICY "Admins see email log" ON public.email_log FOR SELECT TO authenticated
  USING ((SELECT public.fs_is_admin()));
DROP POLICY IF EXISTS "Admins see listing reports" ON public.listing_reports;
CREATE POLICY "Admins see listing reports" ON public.listing_reports FOR SELECT TO authenticated
  USING ((SELECT public.fs_is_admin()));

-- A business can use its tools on a successful ABN check. Only approval
-- links a dealer directory entry and confers a public badge.
CREATE OR REPLACE FUNCTION public.fs_queue_dealer() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT public.fs_is_privileged() OR NEW.account_type IS DISTINCT FROM 'business' THEN RETURN NEW; END IF;
  IF OLD.abn IS DISTINCT FROM NEW.abn OR NEW.abn_verified_at IS NULL THEN
    IF OLD.dealer_id IS NOT NULL THEN
      NEW.dealer_id := NULL;
      UPDATE public.aircraft SET dealer_id=NULL WHERE user_id=NEW.id;
      UPDATE public.dealers SET verified=false WHERE id=OLD.dealer_id AND NOT EXISTS
        (SELECT FROM public.profiles WHERE dealer_id=OLD.dealer_id AND id<>NEW.id);
    END IF;
    UPDATE public.dealer_applications SET status='rejected', rejection_reason='Business verification changed', reviewed_at=now()
      WHERE user_id=NEW.id AND status='pending';
  END IF;
  IF NEW.abn_verified_at IS NOT NULL AND NEW.abn IS NOT NULL AND NEW.dealer_id IS NULL AND NOT EXISTS
    (SELECT FROM public.dealer_applications WHERE user_id=NEW.id AND abn=NEW.abn AND status='pending') THEN
    INSERT INTO public.dealer_applications(user_id,business_name,abn,location)
    VALUES(NEW.id,coalesce(NEW.abn_business_name,NEW.full_name,'Business'),NEW.abn,coalesce(NEW.abn_state,NEW.location,'Australia'));
    NEW.pending_dealer := true;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS queue_business_review ON public.profiles;
CREATE TRIGGER queue_business_review BEFORE UPDATE OF abn,abn_verified_at ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.fs_queue_dealer();
INSERT INTO public.dealer_applications(user_id,business_name,abn,location)
  SELECT id,coalesce(abn_business_name,full_name,'Business'),abn,coalesce(abn_state,location,'Australia')
  FROM public.profiles p WHERE account_type='business' AND dealer_id IS NULL AND abn_verified_at IS NOT NULL AND abn IS NOT NULL
  AND NOT EXISTS (SELECT FROM public.dealer_applications d WHERE d.user_id=p.id AND d.abn=p.abn);

CREATE OR REPLACE FUNCTION public.fs_review_dealer(actor uuid, item uuid, approve boolean, reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  app public.dealer_applications;
  applicant public.profiles;
  directory_id uuid;
  decision text := CASE WHEN approve THEN 'approved' ELSE 'rejected' END;
BEGIN
  SELECT * INTO STRICT applicant FROM public.profiles WHERE id=(SELECT user_id FROM public.dealer_applications WHERE id=item) FOR UPDATE;
  SELECT * INTO STRICT app FROM public.dealer_applications WHERE id=item AND status='pending' FOR UPDATE;
  IF NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL)
    OR actor=app.user_id THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  IF approve THEN
    IF applicant.abn_verified_at IS NULL OR applicant.abn IS NULL OR applicant.abn IS DISTINCT FROM app.abn
      OR applicant.suspended_at IS NOT NULL OR applicant.account_type IS DISTINCT FROM 'business'
      OR applicant.dealer_id IS NOT NULL THEN RAISE EXCEPTION 'verification_required'; END IF;
    INSERT INTO public.dealers(name,location,since,verified,rating)
      VALUES(coalesce(applicant.abn_business_name,app.business_name),app.location,extract(year FROM now()),true,NULL)
      RETURNING id INTO directory_id;
    UPDATE public.profiles SET dealer_id=directory_id, is_dealer=true, pending_dealer=false,
      role=CASE WHEN role='admin' THEN role ELSE 'dealer' END WHERE id=app.user_id;
    UPDATE public.aircraft SET dealer_id=directory_id WHERE user_id=app.user_id;
  ELSIF nullif(btrim(reason),'') IS NULL THEN RAISE EXCEPTION 'reason_required';
  ELSE UPDATE public.profiles SET pending_dealer=false WHERE id=app.user_id;
  END IF;
  UPDATE public.dealer_applications SET status=decision,reviewed_by=actor,reviewed_at=now(),
    rejection_reason=CASE WHEN NOT approve THEN reason END WHERE id=item;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,before,after)
    VALUES(actor,'dealer_app.'||decision,'dealer_applications',item,'{"status":"pending"}',
      jsonb_build_object('status',decision,'dealer_id',directory_id));
  INSERT INTO public.notifications(user_id,type,title,body,link) VALUES
    (app.user_id,'dealer_app.'||decision,'Dealer application '||decision,CASE WHEN approve THEN app.business_name ELSE reason END,'/dashboard');
  RETURN jsonb_build_object('status',decision,'user_id',app.user_id,'business_name',app.business_name);
END $$;
REVOKE ALL ON FUNCTION public.fs_review_dealer(uuid,uuid,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_review_dealer(uuid,uuid,boolean,text) TO service_role;

CREATE OR REPLACE FUNCTION public.fs_review_report(actor uuid, item uuid, decision text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF decision NOT IN ('dismissed','actioned') OR NOT EXISTS
   (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL)
    THEN RAISE EXCEPTION 'invalid_review'; END IF;
  UPDATE public.listing_reports SET reviewed_by=actor,reviewed_at=now(),status=decision WHERE id=item AND status='open';
  IF NOT FOUND THEN RAISE EXCEPTION 'already_reviewed'; END IF;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,before,after)
    VALUES(actor,'report.'||decision,'listing_reports',item,'{"status":"open"}',jsonb_build_object('status',decision));
END $$;
REVOKE ALL ON FUNCTION public.fs_review_report(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_review_report(uuid,uuid,text) TO service_role;
COMMIT;
