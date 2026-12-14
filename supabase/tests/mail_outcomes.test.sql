-- Disposable schema only. All outcomes and recipients are synthetic.
\set ON_ERROR_STOP 1
BEGIN;
UPDATE public.market_release SET is_open=false,first_opened_at=NULL;
CREATE FUNCTION pg_temp.mail_hash(mail text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(mail,'UTF8')),'hex')
$$;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES(md5('mail')::uuid,'one@synthetic.invalid',now());
INSERT INTO public.email_permissions(user_id,programme,email_hash,consent_version,evidence_ref,consented_at)
  VALUES(md5('mail')::uuid,'onboarding',pg_temp.mail_hash('one@synthetic.invalid'),'onboarding-v1','test-consent',now());
INSERT INTO public.email_suppressions(email_hash,scope,reason)
  VALUES(pg_temp.mail_hash('three@synthetic.invalid'),'promotions','unsubscribe');
DO $$
DECLARE actor text;
BEGIN
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='public.email_delivery_outcomes'::regclass);
  FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    ASSERT NOT has_table_privilege(actor,'public.email_delivery_outcomes','SELECT,INSERT,UPDATE,DELETE');
    ASSERT has_function_privilege(actor,'public.fs_record_mail_outcome(text,text,timestamptz,text)','EXECUTE')=(actor='service_role');
    ASSERT has_function_privilege(actor,'public.fs_mail_outcomes_24h()','EXECUTE')=(actor='service_role');
  END LOOP;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  a text := 'one@synthetic.invalid';
  h text := pg_temp.mail_hash(a);
  b text := pg_temp.mail_hash('two@synthetic.invalid');
  c text := pg_temp.mail_hash('three@synthetic.invalid');
  msg text := repeat('a',64);
  n jsonb;
BEGIN
  ASSERT fs_buyer_request(a,'direct','buyer-launch-v1',repeat('1',64),repeat('2',64));
  ASSERT NOT fs_buyer_request('three@synthetic.invalid','direct','buyer-launch-v1',repeat('3',64),repeat('4',64));
  ASSERT NOT fs_record_mail_outcome(msg,'complaint',now(),NULL);
  ASSERT NOT fs_record_mail_outcome(msg,'failed',now(),h);
  ASSERT NOT fs_record_mail_outcome(msg,'unknown',now(),NULL);
  ASSERT NOT fs_record_mail_outcome('bad','hard_bounce',now(),h);
  ASSERT fs_record_mail_outcome(msg,'bounce_review',now(),NULL);
  ASSERT fs_record_mail_outcome(msg,'delayed',now(),NULL);
  ASSERT fs_mailbox_allowed(a,'transactional');
  ASSERT fs_record_mail_outcome(msg,'hard_bounce',now(),h);
  ASSERT fs_record_mail_outcome(msg,'hard_bounce',now(),h);
  ASSERT fs_record_mail_outcome(msg,'delivered',now()-interval '2 days',NULL);
  ASSERT NOT fs_mailbox_allowed(a,'transactional');
  ASSERT NOT fs_buyer_confirm(repeat('1',64));
  ASSERT fs_record_mail_outcome(repeat('b',64),'complaint',now(),b);
  ASSERT NOT fs_buyer_request(' TWO@synthetic.invalid ','direct','buyer-launch-v1',repeat('5',64),repeat('6',64));
  ASSERT NOT fs_mailbox_allowed('two@synthetic.invalid','launch');
  ASSERT fs_record_mail_outcome(repeat('c',64),'suppressed',now(),c);
  ASSERT NOT fs_mailbox_allowed('three@synthetic.invalid','transactional');
  n:=fs_mail_outcomes_24h();
  ASSERT n='{"delivered":1,"bounce_review":1,"delayed":1,"hard_bounce":1,"failed":0,"complaint":1,"suppressed":1}'::jsonb;
END $$;
RESET ROLE;
DO $$
BEGIN
  ASSERT (SELECT email IS NULL AND suppression_reason='bounce' FROM public.buyer_alerts
    WHERE email_hash=pg_temp.mail_hash('one@synthetic.invalid'));
  ASSERT NOT EXISTS(SELECT FROM public.buyer_alerts WHERE email_hash IN
    (pg_temp.mail_hash('two@synthetic.invalid'),pg_temp.mail_hash('three@synthetic.invalid')));
  ASSERT (SELECT withdrawn_at IS NOT NULL FROM public.email_permissions WHERE user_id=md5('mail')::uuid);
  ASSERT (SELECT count(*)=2 FROM public.email_suppressions WHERE email_hash=pg_temp.mail_hash('three@synthetic.invalid'));
  UPDATE public.email_delivery_outcomes SET received_at=now()-interval '25 hours';
  ASSERT fs_mail_outcomes_24h()->>'complaint'='0';
END $$;
ROLLBACK;
\echo 'Synthetic provider outcomes passed'
