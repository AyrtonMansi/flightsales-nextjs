BEGIN;
-- The explicit admin predicate applies on all supported versions. It
-- keeps owners' own rows out of these operational projections at AAL1.
CREATE OR REPLACE VIEW public.fs_ops_listings WITH (security_barrier=true) AS
 SELECT a.id,a.title,a.price,a.manufacturer,a.model,a.year,a.category,a.condition,a.state,a.city,
   a.ttaf,a.eng_hours,a.eng_tbo,a.avionics,a.rego,a.useful_load,a.range_nm,a.fuel_burn,a.cruise_kts,
   a.ifr,a.retractable,a.pressurised,a.glass_cockpit,a.images,a.featured,a.dealer_id,a.user_id,
   a.description,a.specs,a.status,a.created_at,a.updated_at,a.mtow,a.service_ceiling,a.engine_count,
   a.engine_type,a.engine_make,a.avionics_suite,a.autopilot,a.adsb_in,a.adsb_out,a.syn_vis,a.de_ice,
   a.air_con,a.cargo_door,a.parachute,a.damage_history,a.logbooks_complete,a.hangared,a.owner_count,
   a.rejection_reason,a.view_count,a.expires_at,a.renewal_reminder_sent_at,a.model_slug,a.country,
   a.seller_abn_verified, jsonb_build_object('id',d.id,'name',d.name) dealer, d.name dealer_name,
   concat_ws(' ',a.title,a.manufacturer,a.model,a.rego,d.name) search_text
 FROM public.aircraft a LEFT JOIN public.dealers d ON d.id=a.dealer_id
 WHERE (SELECT public.fs_is_admin()) AND a.specs->>'photos_pending' IS DISTINCT FROM 'true';
CREATE OR REPLACE VIEW public.fs_ops_people WITH (security_barrier=true) AS
 SELECT p.*, (SELECT count(*) FROM public.aircraft a WHERE a.user_id=p.id) listings_count,
   concat_ws(' ',p.email,p.full_name) search_text FROM public.profiles p WHERE (SELECT public.fs_is_admin());
CREATE OR REPLACE VIEW public.fs_ops_applications WITH (security_barrier=true) AS
 SELECT d.*, jsonb_build_object('id',p.id,'email',p.email,'full_name',p.full_name) applicant,
   concat_ws(' ',d.business_name,d.location,d.abn,p.email,p.full_name) search_text
 FROM public.dealer_applications d JOIN public.profiles p ON p.id=d.user_id WHERE (SELECT public.fs_is_admin());
CREATE OR REPLACE VIEW public.fs_ops_inbox WITH (security_barrier=true) AS
 SELECT e.*, jsonb_build_object('id',a.id,'title',a.title) aircraft, a.title aircraft_title,
   coalesce(e.type,'enquiry')='enquiry' is_enquiry, concat_ws(' ',e.name,e.email,e.phone,e.message,a.title) search_text
 FROM public.enquiries e LEFT JOIN public.aircraft a ON a.id=e.aircraft_id WHERE (SELECT public.fs_is_admin());
CREATE OR REPLACE VIEW public.fs_ops_content WITH (security_barrier=true) AS
 SELECT n.*,concat_ws(' ',n.title,n.excerpt,n.category,n.slug) search_text FROM public.news_articles n WHERE (SELECT public.fs_is_admin());
CREATE OR REPLACE VIEW public.fs_ops_audit WITH (security_barrier=true) AS
 SELECT a.*,concat_ws(' ',replace(a.action,'.',' '),a.target_type,a.target_id,a.before,a.after) search_text
 FROM public.admin_audit a WHERE (SELECT public.fs_is_admin());
GRANT SELECT ON public.fs_ops_listings,public.fs_ops_people,public.fs_ops_applications,
  public.fs_ops_inbox,public.fs_ops_content,public.fs_ops_audit TO authenticated;

CREATE OR REPLACE FUNCTION public.fs_admin_counts() RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object(
  'listingsPending',(SELECT count(*) FROM public.fs_ops_listings WHERE status='pending'),
  'listingsActive',(SELECT count(*) FROM public.aircraft WHERE status='active'),
  'enquiriesNew',(SELECT count(*) FROM public.fs_ops_inbox WHERE is_enquiry AND status='new'),
  'leadsNew',(SELECT count(*) FROM public.fs_ops_inbox WHERE NOT is_enquiry AND status='new'),
  'dealerAppsPending',(SELECT count(*) FROM public.dealer_applications WHERE status='pending'),
  'reports',(SELECT count(*) FROM public.listing_reports WHERE status='open'),
  'users',(SELECT count(*) FROM public.profiles),
  'dealers',(SELECT count(*) FROM public.dealers WHERE verified),
  'articles',(SELECT count(*) FROM public.news_articles),
  'suspended',(SELECT count(*) FROM public.profiles WHERE suspended_at IS NOT NULL)
 ) WHERE (SELECT public.fs_is_admin());
$$;
REVOKE ALL ON FUNCTION public.fs_admin_counts() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fs_admin_counts() TO authenticated;
-- PostgreSQL 14 relies on the explicit admin predicate and grants above.
-- From 15 onwards also evaluate base-table RLS with the caller's identity.
DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 150000 THEN
    ALTER VIEW public.fs_ops_listings SET (security_invoker=true);
    ALTER VIEW public.fs_ops_people SET (security_invoker=true);
    ALTER VIEW public.fs_ops_applications SET (security_invoker=true);
    ALTER VIEW public.fs_ops_inbox SET (security_invoker=true);
    ALTER VIEW public.fs_ops_content SET (security_invoker=true);
    ALTER VIEW public.fs_ops_audit SET (security_invoker=true);
  END IF;
END $$;
COMMIT;
