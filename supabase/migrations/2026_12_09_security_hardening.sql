-- FlightSales — database security hardening
--
-- HOW TO APPLY
--   Paste the whole file into the Supabase SQL editor (or run it with psql as
--   the `postgres` role) on the live project. It is one transaction: it either
--   applies completely or not at all. It is idempotent — running it twice is
--   harmless.
--
-- WHAT IT CHANGES
--   1. One definition of "who is calling" for every guard (fs_api_role,
--      fs_is_privileged, fs_is_admin). The service-role key and direct SQL
--      connections are privileged; browser sessions (anon / authenticated)
--      never are.
--   2. profiles — the policy set is reset to: read/insert/update your own row,
--      admins read all. A new INSERT guard stops a signed-in user creating
--      their own profile row with role = 'admin' (the old guard only covered
--      UPDATE). email / account_type / id / created_at join the server-only
--      columns, and profiles.email now follows auth.users.email.
--   3. aircraft — the policy set is reset. A new INSERT guard forces
--      status = 'pending', featured = false, view_count = 0 and the owner's
--      real dealer_id for browser inserts, so a listing can no longer be
--      published or featured without review by posting straight to the REST
--      API. The UPDATE guard freezes every moderation column and replaces the
--      blanket "sellers can never change status" rule with the transitions a
--      seller legitimately needs (mark sold, relist, archive, resubmit).
--   4. aircraft.seller_abn_verified — a boolean maintained by trigger, so the
--      public listing query no longer needs to read other users' profiles.
--   5. enquiries — the "anyone can insert" policy is removed (inserts go
--      through /api/enquiries and /api/contact, which rate-limit, verify
--      Turnstile and use the service role). Sellers and admins may only change
--      an enquiry's status.
--   6. dealer_applications, news_articles, casa_cache, affiliates — tightened
--      to what the application actually does.
--   7. admin_users_with_listings_count() is dropped: it was a SECURITY DEFINER
--      function, callable by any visitor, that returned every user's email.
--   8. Every remaining SECURITY DEFINER function gets a pinned search_path.
--
-- AFTER APPLYING
--   Run the read-only checks at the bottom of docs/SECURITY.md to confirm the
--   live policy set matches this file.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. Columns this migration relies on. All already exist on an up-to-date
--    database; the IF NOT EXISTS guards make the file safe on an older one.
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS suspension_reason TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS account_type TEXT DEFAULT 'private';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS pending_dealer BOOLEAN DEFAULT FALSE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS abn_verified_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.aircraft ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE public.aircraft ADD COLUMN IF NOT EXISTS view_count INTEGER DEFAULT 0;
ALTER TABLE public.aircraft ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP WITH TIME ZONE
  DEFAULT (NOW() + INTERVAL '60 days');
ALTER TABLE public.aircraft ADD COLUMN IF NOT EXISTS renewal_reminder_sent_at TIMESTAMP WITH TIME ZONE;

-- Denormalised "seller's ABN has been checked" flag. Maintained by the
-- triggers below; never writable from the browser.
ALTER TABLE public.aircraft ADD COLUMN IF NOT EXISTS seller_abn_verified BOOLEAN NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 1. Caller identity helpers
-- ---------------------------------------------------------------------------

-- The role claim PostgREST attached to this request: 'anon', 'authenticated',
-- 'service_role', or '' when the statement did not come through the API
-- (SQL editor, migrations, the auth service's own triggers, pg_cron).
CREATE OR REPLACE FUNCTION public.fs_api_role()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  );
$$;

-- Privileged = the service-role key, or a connection that is not the API at
-- all. `authenticator` is the role PostgREST logs in as, so an API request
-- that somehow arrives without a role claim is treated as unprivileged.
CREATE OR REPLACE FUNCTION public.fs_is_privileged()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT public.fs_api_role() = 'service_role'
      OR (public.fs_api_role() = '' AND session_user <> 'authenticator');
$$;

-- "Is the signed-in user an active admin?" SECURITY DEFINER so RLS policies
-- on profiles can call it without recursing into themselves.
CREATE OR REPLACE FUNCTION public.fs_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
     WHERE p.id = (SELECT auth.uid())
       AND p.role = 'admin'
       AND p.suspended_at IS NULL
  );
$$;

REVOKE ALL ON FUNCTION public.fs_api_role()      FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fs_is_privileged() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fs_is_admin()      FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fs_api_role()      TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fs_is_privileged() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fs_is_admin()      TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Remove the user-enumeration RPC
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_users_with_listings_count();

-- ---------------------------------------------------------------------------
-- 3. profiles
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Reset the policy set so the live database cannot carry a permissive policy
-- that is not in this repository.
DO $$
DECLARE pol record;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.profiles', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));

CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (public.fs_is_admin());

CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

-- INSERT guard. The browser backfills a missing profile row on first sign-in
-- (see useProfile); without this guard that insert could carry role = 'admin'.
CREATE OR REPLACE FUNCTION public.fs_profiles_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  auth_email text;
BEGIN
  IF public.fs_is_privileged() THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL OR NEW.id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'profiles: you can only create your own profile'
      USING ERRCODE = '42501';
  END IF;

  -- The address the user actually signed up with, not whatever was posted.
  SELECT u.email INTO auth_email FROM auth.users u WHERE u.id = NEW.id;

  NEW := jsonb_populate_record(NEW, jsonb_build_object(
    'email',               COALESCE(auth_email, NEW.email),
    'role',                'private',
    'is_dealer',           false,
    'dealer_id',           NULL,
    'account_type',        CASE WHEN NEW.account_type = 'business' THEN 'business' ELSE 'private' END,
    'pending_dealer',      COALESCE(NEW.account_type = 'business', false),
    'abn',                 NULL,
    'abn_verified_at',     NULL,
    'abn_business_name',   NULL,
    'abn_entity_type',     NULL,
    'abn_status',          NULL,
    'abn_gst_registered',  NULL,
    'abn_postcode',        NULL,
    'abn_state',           NULL,
    'suspended_at',        NULL,
    'suspension_reason',   NULL,
    'subscription_plan',   'hobby',
    'subscription_status', 'inactive',
    'mfa_enrolled',        false,
    'onboarding_step_sent', NULL
  ));
  NEW.created_at := now();
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fs_profiles_insert_guard_trigger ON public.profiles;
CREATE TRIGGER fs_profiles_insert_guard_trigger
  BEFORE INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.fs_profiles_insert_guard();

-- UPDATE guard: the server-only column list, now with the same privilege test
-- as everything else (the old version rejected the SQL editor as well as
-- browsers, and errored when the claims setting was an empty string).
CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  protected_cols CONSTANT text[] := ARRAY[
    'id', 'email', 'created_at', 'account_type',
    'role', 'is_dealer', 'abn', 'abn_verified_at', 'abn_business_name',
    'abn_entity_type', 'abn_status', 'abn_gst_registered', 'abn_postcode',
    'abn_state', 'pending_dealer', 'suspended_at', 'suspension_reason',
    'subscription_plan', 'subscription_status', 'dealer_id',
    'mfa_enrolled', 'onboarding_step_sent'
  ];
  old_row jsonb := to_jsonb(OLD);
  new_row jsonb := to_jsonb(NEW);
  col text;
BEGIN
  IF public.fs_is_privileged() THEN
    RETURN NEW;
  END IF;

  FOREACH col IN ARRAY protected_cols LOOP
    IF (new_row -> col) IS DISTINCT FROM (old_row -> col) THEN
      IF col = 'abn' THEN
        RAISE EXCEPTION 'cannot modify profiles.abn directly (use /api/abn-verify)'
          USING ERRCODE = '42501';
      ELSE
        RAISE EXCEPTION 'cannot modify profiles.%', col
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_columns_trigger ON public.profiles;
CREATE TRIGGER protect_profile_columns_trigger
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_columns();

-- profiles.email is now server-only, so keep it in step with the address the
-- auth service holds. Never allowed to block an email change.
CREATE OR REPLACE FUNCTION public.fs_sync_profile_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS NOT NULL AND NEW.email IS DISTINCT FROM OLD.email THEN
    BEGIN
      UPDATE public.profiles SET email = NEW.email WHERE id = NEW.id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fs_sync_profile_email: could not update profile %: %', NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fs_sync_profile_email_trigger ON auth.users;
CREATE TRIGGER fs_sync_profile_email_trigger
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.fs_sync_profile_email();

-- One-off repair: any profile whose email drifted from the auth record.
UPDATE public.profiles p
   SET email = u.email
  FROM auth.users u
 WHERE u.id = p.id
   AND u.email IS NOT NULL
   AND p.email IS DISTINCT FROM u.email;

-- ---------------------------------------------------------------------------
-- 4. aircraft
-- ---------------------------------------------------------------------------
ALTER TABLE public.aircraft ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE pol record;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'aircraft'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.aircraft', pol.policyname);
  END LOOP;
END $$;

-- Sold listings stay readable so a shared or bookmarked link shows "sold"
-- rather than a 404. Search, landing pages and the sitemap filter to active.
CREATE POLICY "Live listings are public"
  ON public.aircraft FOR SELECT TO anon, authenticated
  USING (status IN ('active', 'sold'));

CREATE POLICY "Owners can view own listings"
  ON public.aircraft FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Admins can view all listings"
  ON public.aircraft FOR SELECT TO authenticated
  USING (public.fs_is_admin());

CREATE POLICY "Owners can insert own listings"
  ON public.aircraft FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Owners can update own listings"
  ON public.aircraft FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Owners can delete own listings"
  ON public.aircraft FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- INSERT guard. Runs for every insert so seller_abn_verified is always
-- derived; the moderation columns are only forced for browser sessions
-- (bulk import and admin tooling use the service role and set them
-- deliberately).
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

DROP TRIGGER IF EXISTS fs_aircraft_insert_guard_trigger ON public.aircraft;
CREATE TRIGGER fs_aircraft_insert_guard_trigger
  BEFORE INSERT ON public.aircraft
  FOR EACH ROW
  EXECUTE FUNCTION public.fs_aircraft_insert_guard();

-- UPDATE guard. Keeps its historical name so the existing trigger binding and
-- any runbook references stay valid.
--
-- Seller-initiated status changes (everything else needs an admin):
--   active   -> sold | archived
--   sold     -> active | archived        (relist only while not expired)
--   pending  -> archived                 (withdraw)
--   rejected -> pending | archived       (resubmit for review)
--   archived -> pending                  (resubmit; restarts the 60-day clock)
CREATE OR REPLACE FUNCTION public.block_seller_status_flip()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  frozen_cols CONSTANT text[] := ARRAY[
    'id', 'user_id', 'dealer_id', 'featured', 'rejection_reason', 'view_count',
    'seller_abn_verified', 'created_at', 'expires_at', 'renewal_reminder_sent_at'
  ];
  old_row jsonb := to_jsonb(OLD);
  new_row jsonb := to_jsonb(NEW);
  col text;
  allowed boolean;
  owner_suspended timestamptz;
BEGIN
  IF public.fs_is_privileged() THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      NEW.seller_abn_verified := COALESCE(
        (SELECT p.abn_verified_at IS NOT NULL FROM public.profiles p WHERE p.id = NEW.user_id),
        false
      );
    END IF;
    RETURN NEW;
  END IF;

  FOREACH col IN ARRAY frozen_cols LOOP
    IF (new_row -> col) IS DISTINCT FROM (old_row -> col) THEN
      RAISE EXCEPTION 'cannot modify aircraft.%', col
        USING ERRCODE = '42501';
    END IF;
  END LOOP;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    allowed :=
         (OLD.status = 'active'   AND NEW.status IN ('sold', 'archived'))
      OR (OLD.status = 'sold'     AND NEW.status IN ('active', 'archived'))
      OR (OLD.status = 'pending'  AND NEW.status = 'archived')
      OR (OLD.status = 'rejected' AND NEW.status IN ('pending', 'archived'))
      OR (OLD.status = 'archived' AND NEW.status = 'pending');

    IF NOT COALESCE(allowed, false) THEN
      RAISE EXCEPTION 'cannot change a listing from % to % without review by FlightSales',
        COALESCE(OLD.status, 'unknown'), COALESCE(NEW.status, 'unknown')
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status IN ('active', 'pending') THEN
      SELECT p.suspended_at INTO owner_suspended
        FROM public.profiles p WHERE p.id = OLD.user_id;
      IF owner_suspended IS NOT NULL THEN
        RAISE EXCEPTION 'aircraft: this account is suspended'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.status = 'active' AND OLD.expires_at IS NOT NULL AND OLD.expires_at <= now() THEN
      RAISE EXCEPTION 'this listing has expired — resubmit it for review to relist'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'pending' THEN
      NEW.rejection_reason         := NULL;
      NEW.expires_at               := now() + INTERVAL '60 days';
      NEW.renewal_reminder_sent_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS block_seller_status_flip_trigger ON public.aircraft;
CREATE TRIGGER block_seller_status_flip_trigger
  BEFORE UPDATE ON public.aircraft
  FOR EACH ROW
  EXECUTE FUNCTION public.block_seller_status_flip();

-- Keep the denormalised flag in step when a profile's ABN check changes.
CREATE OR REPLACE FUNCTION public.fs_sync_seller_abn_verified()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- abn_verified_at is a server-only column, so this only ever fires from the
  -- service role or a direct SQL session, both of which the aircraft guard
  -- lets through.
  IF (NEW.abn_verified_at IS NULL) IS DISTINCT FROM (OLD.abn_verified_at IS NULL) THEN
    UPDATE public.aircraft
       SET seller_abn_verified = (NEW.abn_verified_at IS NOT NULL)
     WHERE user_id = NEW.id
       AND seller_abn_verified IS DISTINCT FROM (NEW.abn_verified_at IS NOT NULL);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fs_sync_seller_abn_verified_trigger ON public.profiles;
CREATE TRIGGER fs_sync_seller_abn_verified_trigger
  AFTER UPDATE OF abn_verified_at ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.fs_sync_seller_abn_verified();

-- Backfill for existing listings.
UPDATE public.aircraft a
   SET seller_abn_verified = (p.abn_verified_at IS NOT NULL)
  FROM public.profiles p
 WHERE p.id = a.user_id
   AND a.seller_abn_verified IS DISTINCT FROM (p.abn_verified_at IS NOT NULL);

-- ---------------------------------------------------------------------------
-- 5. enquiries
-- ---------------------------------------------------------------------------
ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE pol record;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'enquiries'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.enquiries', pol.policyname);
  END LOOP;
END $$;

-- No INSERT policy on purpose: enquiries are written by the API routes with
-- the service role, after rate limiting and bot checks.

CREATE POLICY "Sellers can view enquiries on their listings"
  ON public.enquiries FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.aircraft a
       WHERE a.id = enquiries.aircraft_id
         AND (
           a.user_id = (SELECT auth.uid())
           OR (a.dealer_id IS NOT NULL AND EXISTS (
                 SELECT 1 FROM public.profiles p
                  WHERE p.id = (SELECT auth.uid()) AND p.dealer_id = a.dealer_id))
         )
    )
  );

CREATE POLICY "Admins can view all enquiries"
  ON public.enquiries FOR SELECT TO authenticated
  USING (public.fs_is_admin());

CREATE POLICY "Sellers can update enquiries on their listings"
  ON public.enquiries FOR UPDATE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.aircraft a
             WHERE a.id = enquiries.aircraft_id AND a.user_id = (SELECT auth.uid()))
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.aircraft a
             WHERE a.id = enquiries.aircraft_id AND a.user_id = (SELECT auth.uid()))
  );

CREATE POLICY "Admins can update enquiries"
  ON public.enquiries FOR UPDATE TO authenticated
  USING (public.fs_is_admin())
  WITH CHECK (public.fs_is_admin());

-- Sellers and admins triage enquiries; they do not rewrite what a buyer sent
-- or move an enquiry to another listing.
CREATE OR REPLACE FUNCTION public.fs_enquiries_update_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.fs_is_privileged() THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'enquiries: only the status can be changed'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fs_enquiries_update_guard_trigger ON public.enquiries;
CREATE TRIGGER fs_enquiries_update_guard_trigger
  BEFORE UPDATE ON public.enquiries
  FOR EACH ROW
  EXECUTE FUNCTION public.fs_enquiries_update_guard();

-- ---------------------------------------------------------------------------
-- 6. dealer_applications — an applicant cannot pre-approve their own row
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert own dealer app" ON public.dealer_applications;
CREATE POLICY "Users insert own dealer app"
  ON public.dealer_applications FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND status = 'pending'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND rejection_reason IS NULL
  );

-- ---------------------------------------------------------------------------
-- 7. news_articles — public reads published; admins manage (the admin console
--    edits articles with the signed-in admin's own session)
-- ---------------------------------------------------------------------------
ALTER TABLE public.news_articles ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE pol record;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'news_articles'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.news_articles', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "Published news is viewable by everyone"
  ON public.news_articles FOR SELECT TO anon, authenticated
  USING (published = true);

CREATE POLICY "Admins manage news"
  ON public.news_articles FOR ALL TO authenticated
  USING (public.fs_is_admin())
  WITH CHECK (public.fs_is_admin());

-- ---------------------------------------------------------------------------
-- 8. Policies already retired by earlier migrations. Repeated here so that a
--    database rebuilt from an old schema.sql cannot bring them back.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Service role can insert CASA cache" ON public.casa_cache;
DROP POLICY IF EXISTS "Active affiliates are publicly readable" ON public.affiliates;

-- ---------------------------------------------------------------------------
-- 9. Pin search_path on every SECURITY DEFINER function in public that does
--    not already have one.
-- ---------------------------------------------------------------------------
DO $$
DECLARE fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prosecdef
       AND pg_get_userbyid(p.proowner) = current_user
       AND NOT EXISTS (
         SELECT 1 FROM unnest(COALESCE(p.proconfig, '{}'::text[])) AS cfg
          WHERE cfg LIKE 'search_path=%'
       )
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', fn.signature);
  END LOOP;
END $$;

COMMIT;
