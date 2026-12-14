-- ============================================
-- FLIGHTSALES DATABASE SCHEMA
-- Run this in Supabase SQL Editor
-- ============================================

-- ============================================
-- DEALERS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS dealers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  listings INTEGER DEFAULT 0,
  rating DECIMAL(2,1) DEFAULT 5.0 CHECK (rating >= 0 AND rating <= 5),
  since INTEGER NOT NULL,
  logo TEXT,
  speciality TEXT,
  verified BOOLEAN DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================
-- AIRCRAFT LISTINGS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS aircraft (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  price INTEGER NOT NULL,
  manufacturer TEXT NOT NULL,
  model TEXT NOT NULL,
  year INTEGER NOT NULL,
  category TEXT NOT NULL,
  condition TEXT NOT NULL CHECK (condition IN ('New', 'Pre-Owned', 'Project/Restoration')),
  state TEXT NOT NULL,
  city TEXT NOT NULL,
  ttaf INTEGER NOT NULL DEFAULT 0,
  eng_hours INTEGER,
  eng_tbo INTEGER,
  avionics TEXT,
  rego TEXT UNIQUE,
  useful_load INTEGER,
  range_nm INTEGER,
  fuel_burn INTEGER,
  cruise_kts INTEGER,
  ifr BOOLEAN DEFAULT false,
  retractable BOOLEAN DEFAULT false,
  pressurised BOOLEAN DEFAULT false,
  glass_cockpit BOOLEAN DEFAULT false,
  images TEXT[] DEFAULT '{}',
  featured BOOLEAN DEFAULT false,

  -- Relations
  dealer_id UUID REFERENCES dealers(id),
  user_id UUID REFERENCES auth.users(id),

  -- Content
  description TEXT,
  specs JSONB DEFAULT '{}',

  -- Status
  status TEXT DEFAULT 'pending' CHECK (status IN ('active', 'sold', 'pending')),

  -- Timestamps
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for filtering
CREATE INDEX IF NOT EXISTS idx_aircraft_category ON aircraft(category);
CREATE INDEX IF NOT EXISTS idx_aircraft_manufacturer ON aircraft(manufacturer);
CREATE INDEX IF NOT EXISTS idx_aircraft_state ON aircraft(state);
CREATE INDEX IF NOT EXISTS idx_aircraft_price ON aircraft(price);
CREATE INDEX IF NOT EXISTS idx_aircraft_featured ON aircraft(featured) WHERE featured = true;
CREATE INDEX IF NOT EXISTS idx_aircraft_status ON aircraft(status);
CREATE INDEX IF NOT EXISTS idx_aircraft_condition ON aircraft(condition);
CREATE INDEX IF NOT EXISTS idx_aircraft_dealer ON aircraft(dealer_id);
CREATE INDEX IF NOT EXISTS idx_aircraft_user ON aircraft(user_id);

-- Composite covering the hottest read path in the app: buyer-facing
-- listings and the homepage both run
-- .eq('status','active').order('created_at desc'). The single-column
-- idx_aircraft_status above only helps the equality filter; this one
-- also serves the sort without a separate pass.
CREATE INDEX IF NOT EXISTS idx_aircraft_status_created ON aircraft(status, created_at DESC);

-- ============================================
-- ENQUIRIES TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aircraft_id UUID REFERENCES aircraft(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  message TEXT NOT NULL,
  finance_status TEXT,
  type TEXT DEFAULT 'enquiry' CHECK (type IN ('enquiry', 'finance', 'insurance', 'valuation', 'contact')),
  status TEXT DEFAULT 'new' CHECK (status IN ('new', 'read', 'replied', 'spam', 'archived')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enquiries_aircraft ON enquiries(aircraft_id);
CREATE INDEX IF NOT EXISTS idx_enquiries_status ON enquiries(status);

-- ============================================
-- USER PROFILES TABLE (extends auth.users)
-- ============================================
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT,
  phone TEXT,
  location TEXT,
  is_dealer BOOLEAN DEFAULT false,
  dealer_id UUID REFERENCES dealers(id),
  -- Role: 'private' (default), 'dealer' (kept for backwards-compat with is_dealer), 'admin'.
  -- Replaces the hardcoded admin-email check that previously lived in client code.
  role TEXT DEFAULT 'private' CHECK (role IN ('private', 'dealer', 'admin')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Migration for existing deployments: add the column if it's missing.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'private'
  CHECK (role IN ('private', 'dealer', 'admin'));

-- Parallel FK from aircraft.user_id to profiles.id so PostgREST can embed
-- the seller's profile fields (incl. abn_verified_at) into listing
-- selects. Logically redundant with the existing aircraft.user_id ->
-- auth.users.id FK because profiles.id = auth.users.id, but PostgREST
-- needs the direct FK on the *embedded* table to wire the relationship.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'aircraft_user_id_profiles_fkey'
  ) THEN
    ALTER TABLE aircraft
      ADD CONSTRAINT aircraft_user_id_profiles_fkey
      FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ============================================
-- AIRCRAFT — advanced filter columns (additive)
-- ============================================
-- Added to support the structured advanced filter set on /buy. All NULL-able
-- (or false-defaulting) so existing rows aren't rejected — sellers populate
-- via the SellPage form as listings come on board.

-- Performance
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS mtow INTEGER;             -- max takeoff weight, kg
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS service_ceiling INTEGER;  -- ft

-- Engine
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS engine_count INTEGER;     -- 1, 2, 4
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS engine_type TEXT;         -- 'piston'|'turboprop'|'turbofan'|'electric'
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS engine_make TEXT;         -- 'Continental'|'Lycoming'|'Pratt & Whitney'|'Williams'|'Rotax'|...

-- Avionics & equipment (categorical + booleans)
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS avionics_suite TEXT;      -- 'Garmin G1000/NXi'|'Garmin G3X'|'Garmin G500/600'|'Avidyne'|'Dynon'|'Aspen'|'Steam'
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS autopilot TEXT;           -- 'GFC700'|'KAP140'|'S-TEC'|'None'
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS adsb_in BOOLEAN DEFAULT false;
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS adsb_out BOOLEAN DEFAULT false;
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS syn_vis BOOLEAN DEFAULT false;
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS de_ice BOOLEAN DEFAULT false;
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS air_con BOOLEAN DEFAULT false;
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS cargo_door BOOLEAN DEFAULT false;
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS parachute BOOLEAN DEFAULT false;

-- History & condition
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS damage_history TEXT;      -- 'none'|'minor'|'major'
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS logbooks_complete BOOLEAN DEFAULT false;
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS hangared BOOLEAN DEFAULT false;
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS owner_count INTEGER;

-- Admin moderation
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS rejection_reason TEXT;    -- shown to seller when status='rejected'

-- Profile moderation
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS suspension_reason TEXT;

-- ABN verification — auto-verifies a dealer's business via the Australian
-- Business Register (ABR) lookup. abn_verified_at is the auth signal: any
-- non-null value means we successfully matched an active ABN to this
-- profile. Cached fields below let us show "Verified by ABR" without
-- hitting ABR on every render.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS abn TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS abn_verified_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS abn_business_name TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS abn_entity_type TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS abn_status TEXT;            -- 'Active' | 'Cancelled'
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS abn_gst_registered BOOLEAN;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS abn_postcode TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS abn_state TEXT;
CREATE INDEX IF NOT EXISTS idx_profiles_abn ON profiles(abn);

-- ============================================
-- DEALER APPLICATIONS
-- ============================================
-- Users can apply to become a verified dealer; admin approves/rejects.
-- Approval flips profiles.is_dealer + creates a dealers row.
CREATE TABLE IF NOT EXISTS dealer_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL,
  abn TEXT,
  location TEXT NOT NULL,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason TEXT,
  reviewed_by UUID REFERENCES auth.users(id),
  reviewed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dealer_apps_status ON dealer_applications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dealer_apps_user ON dealer_applications(user_id);

-- ============================================
-- ADMIN AUDIT LOG (Wave 4 — schema seeded now so we can hook into it later)
-- ============================================
CREATE TABLE IF NOT EXISTS admin_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID REFERENCES auth.users(id),
  action TEXT NOT NULL,            -- 'listing.approve', 'user.suspend', etc.
  target_type TEXT NOT NULL,       -- 'aircraft' | 'profile' | 'enquiry' | 'dealer_app' | ...
  target_id UUID,
  before JSONB,
  after JSONB,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_recent ON admin_audit(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_admin ON admin_audit(admin_id, created_at DESC);

-- ============================================
-- IN-APP NOTIFICATIONS
-- ============================================
-- Per-user feed for events: enquiry received, listing approved/rejected,
-- dealer app reviewed, message reply. Surfaces in the dashboard bell.
-- Mirror of what gets emailed so users have an in-app inbox.
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,            -- 'enquiry.received' | 'listing.approved' | 'listing.rejected' | 'dealer_app.approved' | 'dealer_app.rejected' | 'system'
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,                     -- in-app deep link (e.g. /dashboard?tab=enquiries)
  read_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, read_at) WHERE read_at IS NULL;

-- ============================================
-- EMAIL LOG
-- ============================================
-- Every send goes through this for audit + idempotency. If a Resend API
-- call fails, we keep the row with status='failed' for retry. If it
-- succeeds we record the message id from Resend so we can reconcile
-- bounces / complaints out of band.
CREATE TABLE IF NOT EXISTS email_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  to_address TEXT NOT NULL,
  template TEXT NOT NULL,       -- 'enquiry.seller', 'auth.welcome', etc.
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'   -- 'pending'|'sent'|'failed'
    CHECK (status IN ('pending', 'sent', 'failed')),
  provider_id TEXT,             -- Resend message id once sent
  error TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_log_recent ON email_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_log_failed ON email_log(status, created_at DESC) WHERE status = 'failed';

-- ============================================
-- SAVED/WATCHLIST TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS saved_aircraft (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  aircraft_id UUID NOT NULL REFERENCES aircraft(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(user_id, aircraft_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_user ON saved_aircraft(user_id);

-- ============================================
-- NEWS ARTICLES TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS news_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  content TEXT,
  category TEXT NOT NULL,
  date DATE NOT NULL,
  read_time INTEGER DEFAULT 5,
  image_url TEXT,
  slug TEXT UNIQUE,
  published BOOLEAN DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_news_published ON news_articles(published, date DESC);

-- ============================================
-- CASA CACHE TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS casa_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rego TEXT UNIQUE NOT NULL,
  data JSONB NOT NULL,
  cached_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_casa_cache_rego ON casa_cache(rego);
CREATE INDEX IF NOT EXISTS idx_casa_cache_time ON casa_cache(cached_at);

-- ============================================
-- ROW LEVEL SECURITY POLICIES
-- ============================================

-- Aircraft: Anyone can read active listings, admins see all
ALTER TABLE aircraft ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Active aircraft viewable by everyone"
  ON aircraft FOR SELECT
  USING (status = 'active' OR auth.uid() = user_id);

CREATE POLICY "Users can insert their own listings"
  ON aircraft FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own listings"
  ON aircraft FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete their own listings"
  ON aircraft FOR DELETE
  USING (auth.uid() = user_id);

-- Dealers: Anyone can read
ALTER TABLE dealers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Dealers are viewable by everyone"
  ON dealers FOR SELECT
  TO anon, authenticated
  USING (true);

-- Enquiries. No INSERT policy: rows are written by /api/enquiries and
-- /api/contact with the service role, after rate limiting and bot checks.
ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Aircraft owners can view their enquiries"
  ON enquiries FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM aircraft a
      WHERE a.id = enquiries.aircraft_id
      AND (a.user_id = auth.uid() OR EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.id = auth.uid()
        AND p.dealer_id = a.dealer_id
      ))
    )
  );

CREATE POLICY "Aircraft owners can update enquiry status"
  ON enquiries FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM aircraft a
      WHERE a.id = enquiries.aircraft_id
      AND a.user_id = auth.uid()
    )
  );

-- Profiles
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own profile"
  ON profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can insert own profile"
  ON profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can update own profile"
  ON profiles FOR UPDATE
  USING (auth.uid() = id);

-- Saved aircraft
ALTER TABLE saved_aircraft ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can CRUD own saves"
  ON saved_aircraft
  FOR ALL
  USING (auth.uid() = user_id);

-- News: Anyone can read published
ALTER TABLE news_articles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Published news is viewable by everyone"
  ON news_articles FOR SELECT
  USING (published = true);

-- CASA cache: anyone can read; only the server (service role) writes.
ALTER TABLE casa_cache ENABLE ROW LEVEL SECURITY;

CREATE POLICY "CASA cache is viewable by everyone"
  ON casa_cache FOR SELECT
  TO anon, authenticated
  USING (true);


-- ============================================
-- FUNCTIONS & TRIGGERS
-- ============================================

-- Auto-update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';

CREATE OR REPLACE TRIGGER update_aircraft_updated_at
  BEFORE UPDATE ON aircraft
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

CREATE OR REPLACE TRIGGER update_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Auto-create profile on user signup. The LoginPage register form passes
-- full_name, phone, and account_type via auth.signUp's options.data; without
-- pulling them through here, business signups would silently land as
-- 'private' accounts and never reach the dealer-application admin queue.
--
-- Wrapped in EXCEPTION so a profile insert failure (RLS misconfig, missing
-- column on a stale DB, etc.) never blocks signup itself — the React app
-- will backfill the profile on first sign-in via ensureProfile().
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  meta_account_type TEXT;
BEGIN
  meta_account_type := CASE
    WHEN NEW.raw_user_meta_data->>'account_type' = 'business' THEN 'business'
    ELSE 'private'
  END;

  BEGIN
    INSERT INTO profiles (id, email, full_name, phone, account_type, pending_dealer)
    VALUES (
      NEW.id,
      NEW.email,
      COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
      NULLIF(NEW.raw_user_meta_data->>'phone', ''),
      meta_account_type,
      meta_account_type = 'business'
    )
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'handle_new_user: profile insert failed for %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION handle_new_user();

-- ============================================
-- SEED DATA — intentionally empty.
-- ============================================
-- The dealers + news_articles seed blocks that lived here were
-- deceiving once the site went public (fake businesses shown to real
-- buyers as if they were verified). Removed pre-launch.
--
-- If you need fixture data for local dev or tests, keep it under
-- tests/fixtures/ so it can't accidentally leak into production
-- again. Real dealers come through the dealer-applications flow;
-- real news through the admin News tab.

-- ============================================
-- LAUNCH WAVE: view tracking, listing expiry, reports, 2FA flag
-- All additive. Existing rows get sane defaults.
-- ============================================

-- Per-listing view counter (debounced + cookie'd in /api/views)
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS view_count INTEGER DEFAULT 0;

-- Listing expiry — auto-archived 60 days after creation; renewal email
-- 7 days before. Vercel cron at /api/cron/expire-listings handles both.
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP WITH TIME ZONE
  DEFAULT (NOW() + INTERVAL '60 days');
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS renewal_reminder_sent_at TIMESTAMP WITH TIME ZONE;

-- expires_at is scanned in full by the daily expire-listings cron
-- (.lte('expires_at', ...) / .gt('expires_at', ...)) with no index today.
CREATE INDEX IF NOT EXISTS idx_aircraft_expires_at ON aircraft(expires_at);

-- Admin flag — has the user enrolled an MFA factor with Supabase yet?
-- The check still runs against auth.mfa_factors at request time but this
-- column lets us surface "Enroll 2FA" prompts in the admin UI.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS mfa_enrolled BOOLEAN DEFAULT false;

-- ============================================
-- REPORTED LISTINGS
-- Anyone can flag a listing as suspicious; admin reviews in the
-- "Reports" tab (hooked into existing AdminPage).
-- ============================================
CREATE TABLE IF NOT EXISTS listing_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aircraft_id UUID NOT NULL REFERENCES aircraft(id) ON DELETE CASCADE,
  reporter_user_id UUID REFERENCES auth.users(id),
  reporter_email TEXT,             -- if reporter wasn't logged in
  reason TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'dismissed', 'actioned')),
  reviewed_by UUID REFERENCES auth.users(id),
  reviewed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON listing_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_aircraft ON listing_reports(aircraft_id);

-- Expand the aircraft.status check to include 'rejected' (admin reject
-- with reason) and 'archived' (auto-set on expiry). Existing rows stay
-- valid — both new values are additive.
ALTER TABLE aircraft DROP CONSTRAINT IF EXISTS aircraft_status_check;
ALTER TABLE aircraft ADD CONSTRAINT aircraft_status_check
  CHECK (status IN ('pending', 'active', 'sold', 'rejected', 'archived'));

-- ============================================
-- SAVED SEARCHES + DIGEST
-- ============================================
-- Logged-in users can save filter sets and receive a daily/weekly
-- email digest of new matching listings. The Vercel cron at
-- /api/cron/saved-search-digest walks open searches, queries for
-- matches since last_sent_at, and emails when there's anything new.
CREATE TABLE IF NOT EXISTS saved_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- Encoded filter state (same shape as filterReducer's toQueryFilters
  -- output). JSONB so we can grow the schema without re-migrating.
  filters JSONB NOT NULL DEFAULT '{}',
  -- Frequency: 'daily' | 'weekly' | 'instant' (instant = realtime alert
  -- via notifications table; daily/weekly = email digest)
  frequency TEXT NOT NULL DEFAULT 'daily'
    CHECK (frequency IN ('daily', 'weekly', 'instant', 'off')),
  last_sent_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_saved_searches_user ON saved_searches(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_saved_searches_due ON saved_searches(frequency, last_sent_at NULLS FIRST)
  WHERE frequency IN ('daily', 'weekly');

-- Onboarding drip dedup column. Tracks the last drip step we sent to
-- this user ('day2' | 'day7'). Cheap dedup — no separate event row
-- needed at this volume.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS onboarding_step_sent TEXT;

-- ============================================================
-- STORAGE — listing photos bucket
-- ============================================================
-- The /sell page calls supabase.storage.from('aircraft-images').upload(),
-- so we provision the bucket + the policies it needs in the same
-- migration as the tables. Idempotent: re-running this whole file is
-- always safe.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('aircraft-images', 'aircraft-images', true, 5242880,
        ARRAY['image/jpeg','image/png','image/webp','image/gif']::text[])
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','image/gif']::text[];

-- Public read so listing photos can render anonymously on /buy and
-- /listings/[id] without an auth round-trip.
DROP POLICY IF EXISTS "Aircraft images are publicly readable" ON storage.objects;
CREATE POLICY "Aircraft images are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'aircraft-images');

-- Authenticated users can upload to their own listing folder. Path
-- pattern is "<listing_id>/<timestamp>.<ext>" — RLS on the listings
-- table already gates which listing_id the user owns, so a logged-in
-- user can only add to a listing they actually created.
DROP POLICY IF EXISTS "Authenticated users can upload aircraft images" ON storage.objects;
CREATE POLICY "Authenticated users can upload aircraft images"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'aircraft-images');

DROP POLICY IF EXISTS "Authenticated users can update aircraft images" ON storage.objects;
CREATE POLICY "Authenticated users can update aircraft images"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'aircraft-images');

DROP POLICY IF EXISTS "Authenticated users can delete aircraft images" ON storage.objects;
CREATE POLICY "Authenticated users can delete aircraft images"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'aircraft-images');

-- ============================================================
-- AIRCRAFT CATALOGUE — makes, models, aliases
-- ============================================================
-- The static catalogue (top ~200 models with verified specs) ships in
-- the JS bundle (src/lib/aircraftCatalogueSeed.js) so the picker works
-- on day one even with an empty DB. These tables let admins + bulk
-- imports (FAA, CASA registers) extend the catalogue beyond the seed.
-- The runtime hook merges seed + DB so additions appear automatically.

CREATE TABLE IF NOT EXISTS aircraft_makes (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,                    -- 'cessna'
  name TEXT NOT NULL UNIQUE,                    -- 'Cessna'
  country TEXT,                                 -- 'USA'
  founded_year INTEGER,
  active BOOLEAN DEFAULT true,
  homepage_url TEXT,
  wikipedia_url TEXT,
  logo_url TEXT,
  source TEXT DEFAULT 'crowdsourced',           -- seed | faa | casa | crowdsourced
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS aircraft_models (
  id SERIAL PRIMARY KEY,
  make_slug TEXT NOT NULL REFERENCES aircraft_makes(slug) ON DELETE CASCADE,
  family TEXT NOT NULL,                         -- '172'
  variant TEXT,                                 -- 'S Skyhawk'
  full_name TEXT NOT NULL,                      -- 'Cessna 172S Skyhawk'
  slug TEXT NOT NULL UNIQUE,                    -- 'cessna-172s-skyhawk'
  type_designator TEXT,                         -- 'C172' (ICAO Doc 8643)
  category TEXT NOT NULL,                       -- maps to CATEGORIES
  mission TEXT[] DEFAULT '{}',                  -- {trainer,tourer}
  -- Lifecycle
  year_first INTEGER,
  year_last INTEGER,                            -- NULL if in production
  -- Performance specs (NULL where unknown)
  mtow_kg INTEGER,
  seats INTEGER,
  engine_type TEXT,
  engine_count INTEGER DEFAULT 1,
  cruise_kts INTEGER,
  range_nm INTEGER,
  fuel_burn_lph INTEGER,
  ceiling_ft INTEGER,
  -- Metadata
  wikipedia_url TEXT,
  hero_image_url TEXT,
  description TEXT,
  -- Provenance
  source TEXT DEFAULT 'crowdsourced',           -- seed | faa | casa | crowdsourced | wiki
  source_updated_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE (make_slug, full_name)
);

-- Aliases — every spelling/abbreviation that should resolve to the same
-- canonical model. "C-172", "Skyhawk", "C172S" all map to the Cessna 172S
-- row. Powers fuzzy matching from existing free-text listings + sloppy
-- search input.
CREATE TABLE IF NOT EXISTS aircraft_model_aliases (
  id SERIAL PRIMARY KEY,
  model_slug TEXT NOT NULL REFERENCES aircraft_models(slug) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  alias_normalized TEXT NOT NULL,               -- lowercase, no spaces/hyphens
  UNIQUE (alias_normalized)
);

CREATE INDEX IF NOT EXISTS idx_models_make ON aircraft_models(make_slug);
CREATE INDEX IF NOT EXISTS idx_models_category ON aircraft_models(category);
CREATE INDEX IF NOT EXISTS idx_models_type_designator ON aircraft_models(type_designator);
CREATE INDEX IF NOT EXISTS idx_models_mission ON aircraft_models USING GIN(mission);
CREATE INDEX IF NOT EXISTS idx_models_fts ON aircraft_models
  USING GIN (to_tsvector('english',
    coalesce(full_name,'') || ' ' ||
    coalesce(type_designator,'') || ' ' ||
    coalesce(family,'') || ' ' ||
    coalesce(variant,'')
  ));
CREATE INDEX IF NOT EXISTS idx_aliases_normalized ON aircraft_model_aliases(alias_normalized);

-- Wire to listings — nullable so existing free-text listings still work.
ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS model_slug TEXT
  REFERENCES aircraft_models(slug) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_aircraft_model_slug ON aircraft(model_slug);

-- RLS — catalogue tables are publicly readable; only service role writes
-- (admin + import scripts use service role key).
ALTER TABLE aircraft_makes ENABLE ROW LEVEL SECURITY;
ALTER TABLE aircraft_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE aircraft_model_aliases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Aircraft makes are publicly readable" ON aircraft_makes;
CREATE POLICY "Aircraft makes are publicly readable"
  ON aircraft_makes FOR SELECT USING (true);

DROP POLICY IF EXISTS "Aircraft models are publicly readable" ON aircraft_models;
CREATE POLICY "Aircraft models are publicly readable"
  ON aircraft_models FOR SELECT USING (true);

DROP POLICY IF EXISTS "Aircraft model aliases are publicly readable" ON aircraft_model_aliases;
CREATE POLICY "Aircraft model aliases are publicly readable"
  ON aircraft_model_aliases FOR SELECT USING (true);

-- ============================================================
-- BUSINESS / DEALER ACCOUNT TYPE — extends profiles
-- ============================================================
-- Users now self-select Private vs Business at signup. Business path
-- creates a dealer_applications row + flags pending_dealer=true; admin
-- approval flips role to 'dealer' and clears the pending flag.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS account_type TEXT DEFAULT 'private'
    CHECK (account_type IN ('private', 'business'));

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS pending_dealer BOOLEAN DEFAULT FALSE;

-- Subscription plan + status. 'hobby' = free; everything else needs a
-- live Stripe sub. Stripe wiring is a separate sprint — these columns
-- exist so the BusinessDashboard can read state from day one.
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS subscription_plan TEXT DEFAULT 'hobby'
    CHECK (subscription_plan IN ('hobby','private_premium','dealer_lite','pro','enterprise'));

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'inactive'
    CHECK (subscription_status IN ('inactive','trial','active','past_due','cancelled'));

-- Index for fast "find all pending dealers" admin queries
CREATE INDEX IF NOT EXISTS idx_profiles_pending_dealer ON profiles(pending_dealer) WHERE pending_dealer = TRUE;

-- ============================================================
-- AFFILIATE PARTNERS — finance, insurance, escrow, maintenance,
-- training, inspection, transport. Pluggable: each partner has
-- targeting rules, lead-capture method, commission terms. Lead
-- rows track every referral + delivery status + conversion.
-- ============================================================

CREATE TABLE IF NOT EXISTS affiliates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN (
    'finance', 'insurance', 'escrow', 'maintenance',
    'training', 'inspection', 'transport', 'other'
  )),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'paused', 'terminated')),

  -- Public-facing branding
  logo_url TEXT,
  website_url TEXT,
  description TEXT,                          -- shown on partner card
  cta_text TEXT,                             -- e.g. "Get a finance quote"

  -- Targeting — when this partner's CTA appears
  min_listing_price INTEGER,
  max_listing_price INTEGER,
  categories TEXT[],                         -- empty = all categories
  states TEXT[],                             -- empty = anywhere in AU
  display_priority INTEGER DEFAULT 100,      -- lower = shown first when multiple match

  -- Lead delivery — how we hand the lead to the partner
  lead_capture_method TEXT NOT NULL DEFAULT 'email'
    CHECK (lead_capture_method IN ('email', 'webhook', 'api')),
  lead_email TEXT,                           -- for method='email'
  lead_webhook_url TEXT,                     -- for method='webhook' (POST)
  api_endpoint_url TEXT,                     -- for method='api'
  api_credential_secret TEXT,                -- encrypted; admin-only

  -- Business terms
  commission_pct NUMERIC(5, 2),              -- our cut % (info only — payout
                                             -- is reconciled manually for v1)
  contract_url TEXT,                         -- link to signed agreement

  -- Internal contact
  contact_name TEXT,
  contact_email TEXT,
  notes TEXT,                                -- admin-only

  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_affiliates_status ON affiliates(status);
CREATE INDEX IF NOT EXISTS idx_affiliates_type   ON affiliates(type);

-- Lead rows — one per referral. Tracks who sent it, the listing context,
-- delivery state, and (for converted leads) the deal value + commission.
CREATE TABLE IF NOT EXISTS affiliate_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  affiliate_id UUID NOT NULL REFERENCES affiliates(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  listing_id UUID REFERENCES aircraft(id) ON DELETE SET NULL,

  user_name TEXT NOT NULL,
  user_email TEXT NOT NULL,
  user_phone TEXT,
  message TEXT,

  -- Pipeline state
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'contacted', 'quoted', 'converted', 'dead')),
  conversion_value NUMERIC,                  -- closed deal amount
  commission_amount NUMERIC,                 -- our payout

  -- Delivery — did the partner actually receive it?
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'delivered', 'failed')),
  delivery_response JSONB,                   -- partner's reply (webhook/api)
  delivery_error TEXT,                       -- if failed

  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_affiliate_leads_affiliate ON affiliate_leads(affiliate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_affiliate_leads_status    ON affiliate_leads(status);
CREATE INDEX IF NOT EXISTS idx_affiliate_leads_user      ON affiliate_leads(user_id);

ALTER TABLE affiliates       ENABLE ROW LEVEL SECURITY;
ALTER TABLE affiliate_leads  ENABLE ROW LEVEL SECURITY;

-- The public never reads this table directly — it holds partner API keys and
-- webhook secrets. The /partners page and listing CTAs read the
-- column-limited affiliates_public view below. Lead inserts go through
-- /api/affiliate-leads with the service role.
DROP VIEW IF EXISTS affiliates_public;
CREATE VIEW affiliates_public AS
  SELECT id, slug, name, type, logo_url, website_url, description, cta_text,
         min_listing_price, max_listing_price, categories, states, display_priority
    FROM affiliates
   WHERE status = 'active';
GRANT SELECT ON affiliates_public TO anon, authenticated;
REVOKE SELECT ON affiliates FROM anon;

DROP POLICY IF EXISTS "Admins manage affiliates" ON affiliates;
CREATE POLICY "Admins manage affiliates"
  ON affiliates FOR ALL
  TO authenticated
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'));

DROP POLICY IF EXISTS "Users see own affiliate leads" ON affiliate_leads;
CREATE POLICY "Users see own affiliate leads"
  ON affiliate_leads FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()
         OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'));

-- ============================================================
-- SECURITY HARDENING (audit follow-up)
-- ============================================================
-- 1) Column-level lock on profiles. The existing UPDATE policy is
--    `USING (auth.uid() = id)` — column-blind, which means any signed-in
--    user could promote themselves to admin by calling
--    .from('profiles').update({ role: 'admin' }) from the browser.
--
--    This trigger blocks non-service-role writes to the columns that
--    only the server (admin routes, abn-verify route) is allowed to
--    mutate. Service-role bypasses via auth.role().
-- ============================================================

-- Data-driven rewrite of the same check: one array is the single source
-- of truth for "which profile columns are server-only," instead of 16
-- hand-written IF blocks. A future sensitive column (e.g. a Stripe
-- customer id) is now a one-line addition to protected_cols instead of a
-- new IF block someone has to remember to write — same columns blocked,
-- same bypass, same error text.
CREATE OR REPLACE FUNCTION protect_profile_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_role TEXT;
  protected_cols CONSTANT TEXT[] := ARRAY[
    'role', 'is_dealer', 'abn', 'abn_verified_at', 'abn_business_name',
    'abn_entity_type', 'abn_status', 'abn_gst_registered', 'abn_postcode',
    'abn_state', 'pending_dealer', 'suspended_at', 'suspension_reason',
    'subscription_plan', 'subscription_status', 'dealer_id'
  ];
  col TEXT;
BEGIN
  -- Service role bypasses (server admin routes, abn-verify route).
  caller_role := COALESCE(
    current_setting('request.jwt.claims', true)::jsonb->>'role',
    ''
  );
  IF caller_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Anyone else: ensure the protected columns are unchanged.
  FOREACH col IN ARRAY protected_cols LOOP
    IF (to_jsonb(NEW) ->> col) IS DISTINCT FROM (to_jsonb(OLD) ->> col) THEN
      IF col = 'abn' THEN
        RAISE EXCEPTION 'cannot modify profiles.abn directly (use /api/abn-verify)';
      ELSE
        RAISE EXCEPTION 'cannot modify profiles.%', col;
      END IF;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_columns_trigger ON profiles;
CREATE TRIGGER protect_profile_columns_trigger
  BEFORE UPDATE ON profiles
  FOR EACH ROW
  EXECUTE FUNCTION protect_profile_columns();

-- ============================================================
-- 2) RLS on the six unprotected tables. PostgREST was exposing them
--    to any signed-in session. Default-deny + owner-only SELECT +
--    admin SELECT-all + admin-only mutations.
-- ============================================================

-- dealer_applications
ALTER TABLE dealer_applications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users see own dealer app"           ON dealer_applications;
DROP POLICY IF EXISTS "Admins see all dealer apps"         ON dealer_applications;
DROP POLICY IF EXISTS "Users insert own dealer app"        ON dealer_applications;
DROP POLICY IF EXISTS "Admins update dealer apps"          ON dealer_applications;
CREATE POLICY "Users see own dealer app"           ON dealer_applications FOR SELECT TO authenticated
  USING (user_id = auth.uid()
         OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'));
CREATE POLICY "Users insert own dealer app"        ON dealer_applications FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY "Admins update dealer apps"          ON dealer_applications FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'));

-- admin_audit (read-only to admins; writes only via service role)
ALTER TABLE admin_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins see audit log" ON admin_audit;
CREATE POLICY "Admins see audit log" ON admin_audit FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'));

-- notifications (owner reads, server inserts via service role, owner marks read)
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users see own notifications"   ON notifications;
DROP POLICY IF EXISTS "Users update own notifications" ON notifications;
CREATE POLICY "Users see own notifications"   ON notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "Users update own notifications" ON notifications FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- email_log (admin-only read; writes via service role)
ALTER TABLE email_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins see email log" ON email_log;
CREATE POLICY "Admins see email log" ON email_log FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'));

-- listing_reports (admin-only read; inserts go through /api/reports via service role)
ALTER TABLE listing_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins see listing reports" ON listing_reports;
CREATE POLICY "Admins see listing reports" ON listing_reports FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin'));

-- saved_searches (owner-only CRUD)
ALTER TABLE saved_searches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users CRUD own saved searches" ON saved_searches;
CREATE POLICY "Users CRUD own saved searches" ON saved_searches FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================
-- 3) Restrict aircraft status flips so sellers can't bypass admin
--    approval by self-flipping pending -> active. Owners may update
--    most fields (price, photos, description) but NOT status. Admin
--    server routes use service role + bypass this.
-- ============================================================
DROP POLICY IF EXISTS "Owners can update own listing" ON aircraft;
DROP POLICY IF EXISTS "Authenticated users can update aircraft" ON aircraft;
CREATE POLICY "Owners can update own listing content" ON aircraft
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Block sellers from setting status to anything other than what it already is.
-- (Service role bypasses, so admin routes can still update status.)
CREATE OR REPLACE FUNCTION block_seller_status_flip()
RETURNS TRIGGER AS $$
DECLARE
  caller_role TEXT;
BEGIN
  caller_role := COALESCE(current_setting('request.jwt.claims', true)::jsonb->>'role', '');
  IF caller_role = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'cannot modify aircraft.status — admin only (use /api/admin/listings)';
  END IF;
  IF NEW.featured IS DISTINCT FROM OLD.featured THEN
    RAISE EXCEPTION 'cannot modify aircraft.featured — admin only';
  END IF;
  IF NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
    RAISE EXCEPTION 'cannot modify aircraft.rejection_reason — admin only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS block_seller_status_flip_trigger ON aircraft;
CREATE TRIGGER block_seller_status_flip_trigger
  BEFORE UPDATE ON aircraft
  FOR EACH ROW
  EXECUTE FUNCTION block_seller_status_flip();

-- ============================================================
-- 4) Storage policy hardening — tie listingId-folder uploads to
--    listing ownership. The previous policies let any authenticated
--    user upload/update/delete into ANY listingId/ prefix. With the
--    path pattern "<listing_id>/<timestamp>.<ext>", we check that
--    the first folder segment is a listing owned by auth.uid().
-- ============================================================

DROP POLICY IF EXISTS "Authenticated users can upload aircraft images" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can update aircraft images" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete aircraft images" ON storage.objects;

-- INSERT: must own the listing the path is under.
CREATE POLICY "Owners can upload aircraft images"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'aircraft-images'
    AND EXISTS (
      SELECT 1 FROM aircraft
      WHERE id::text = (storage.foldername(name))[1]
        AND user_id = auth.uid()
    )
  );

-- UPDATE: same ownership test.
CREATE POLICY "Owners can update aircraft images"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'aircraft-images'
    AND EXISTS (
      SELECT 1 FROM aircraft
      WHERE id::text = (storage.foldername(name))[1]
        AND user_id = auth.uid()
    )
  );

-- DELETE: same ownership test.
CREATE POLICY "Owners can delete aircraft images"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'aircraft-images'
    AND EXISTS (
      SELECT 1 FROM aircraft
      WHERE id::text = (storage.foldername(name))[1]
        AND user_id = auth.uid()
    )
  );

-- ============================================================
-- 5) Worldwide location support — adds aircraft.country (ISO 3166-1
--    alpha-2). Defaults to 'AU' so every existing listing remains
--    valid and continues showing up under Oceania > Australia in
--    the new Location cascade. Set NOT NULL once the backfill is
--    confirmed; left nullable for safety on the initial migration.
-- ============================================================

ALTER TABLE aircraft ADD COLUMN IF NOT EXISTS country TEXT DEFAULT 'AU';
UPDATE aircraft SET country = 'AU' WHERE country IS NULL;
CREATE INDEX IF NOT EXISTS idx_aircraft_country ON aircraft(country);

-- ============================================================
-- 6) Enquiry status pipeline (migration 2026_08_20). The seller dashboard
--    and the admin lead board use a wider status vocabulary than the
--    original table definition allowed.
-- ============================================================
ALTER TABLE enquiries DROP CONSTRAINT IF EXISTS enquiries_status_check;
ALTER TABLE enquiries ADD CONSTRAINT enquiries_status_check
  CHECK (status IN (
    'new', 'read', 'replied', 'spam', 'archived',
    'contacted', 'negotiating', 'sold',
    'qualified', 'assigned', 'converted', 'lost'
  ));

-- ============================================================
-- 7) Atomic view counter (migration 2026_08_20). Called by /api/views with
--    the service role only.
-- ============================================================
CREATE OR REPLACE FUNCTION increment_view_count(aircraft_id UUID)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE aircraft
     SET view_count = COALESCE(view_count, 0) + 1
   WHERE id = aircraft_id;
$$;
REVOKE EXECUTE ON FUNCTION increment_view_count(UUID) FROM PUBLIC, anon, authenticated;

-- ============================================================
-- 8) Security hardening (migration 2026_12_09_security_hardening.sql).
--    This block is the authoritative definition of who may read and write
--    profiles, aircraft, enquiries and news. It resets the policy sets on
--    those tables, so anything declared for them earlier in this file is
--    superseded here. Keep it identical to the migration.
-- ============================================================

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

-- 2026_12_13_01_marketplace.sql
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

-- 2026_12_13_02_trust.sql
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

-- 2026_12_13_03_operations.sql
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

-- 2026_12_13_04_search.sql
BEGIN;
ALTER TABLE public.aircraft ADD COLUMN IF NOT EXISTS tbo_remaining numeric GENERATED ALWAYS AS (
  CASE WHEN eng_tbo>0 AND eng_hours IS NOT NULL THEN 100*(eng_tbo-eng_hours)/eng_tbo END
) STORED;
CREATE INDEX IF NOT EXISTS idx_active_tbo ON public.aircraft(tbo_remaining) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_active_recent ON public.aircraft(created_at DESC,id) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_active_price ON public.aircraft(price,id) WHERE status='active';

-- A row counts towards every facet if all filters match. If it misses
-- exactly one dimension, count it only for that dimension's alternatives.
CREATE OR REPLACE FUNCTION public.aircraft_facet_counts(filters jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH matched AS MATERIALIZED (
  SELECT a.category,a.manufacturer,a.model,a.state,a.country,a.condition,a.engine_count,a.engine_type,a.engine_make,a.avionics_suite,a.autopilot,a.damage_history,
    array_remove(ARRAY[
      CASE WHEN filters ? 'categories' AND NOT coalesce((filters->'categories') ? a.category::text,false) THEN 'categoryCounts' END,
      CASE WHEN filters ? 'manufacturers' AND NOT coalesce((filters->'manufacturers') ? a.manufacturer::text,false) THEN 'makeCounts' END,
      CASE WHEN filters ? 'models' AND NOT coalesce((filters->'models') ? a.model::text,false) THEN 'modelCounts' END,
      CASE WHEN filters ? 'states' AND NOT coalesce((filters->'states') ? a.state::text,false) THEN 'stateCounts' END,
      CASE WHEN filters ? 'countries' AND NOT coalesce((filters->'countries') ? a.country::text,false) THEN 'countryCounts' END,
      CASE WHEN filters ? 'conditions' AND NOT coalesce((filters->'conditions') ? a.condition::text,false) THEN 'conditionCounts' END,
      CASE WHEN filters ? 'engineCounts' AND NOT coalesce((filters->'engineCounts') ? a.engine_count::text,false) THEN 'engineCountCounts' END,
      CASE WHEN filters ? 'engineTypes' AND NOT coalesce((filters->'engineTypes') ? a.engine_type::text,false) THEN 'engineTypeCounts' END,
      CASE WHEN filters ? 'engineMakes' AND NOT coalesce((filters->'engineMakes') ? a.engine_make::text,false) THEN 'engineMakeCounts' END,
      CASE WHEN filters ? 'avionicsSuites' AND NOT coalesce((filters->'avionicsSuites') ? a.avionics_suite::text,false) THEN 'avSuiteCounts' END,
      CASE WHEN filters ? 'autopilots' AND NOT coalesce((filters->'autopilots') ? a.autopilot::text,false) THEN 'autopilotCounts' END,
      CASE WHEN filters ? 'damageHistory' AND NOT coalesce((filters->'damageHistory') ? a.damage_history::text,false) THEN 'damageCounts' END
    ],NULL) misses
  FROM public.aircraft a WHERE a.status='active'
    AND (NOT filters ? 'minPrice' OR a.price >= (filters->>'minPrice')::numeric)
    AND (NOT filters ? 'maxPrice' OR a.price <= (filters->>'maxPrice')::numeric)
    AND (NOT filters ? 'yearFrom' OR a.year >= (filters->>'yearFrom')::numeric)
    AND (NOT filters ? 'yearTo' OR a.year <= (filters->>'yearTo')::numeric)
    AND (NOT filters ? 'maxHours' OR a.ttaf <= (filters->>'maxHours')::numeric)
    AND (NOT filters ? 'cruiseMin' OR a.cruise_kts >= (filters->>'cruiseMin')::numeric)
    AND (NOT filters ? 'rangeMin' OR a.range_nm >= (filters->>'rangeMin')::numeric)
    AND (NOT filters ? 'usefulLoadMin' OR a.useful_load >= (filters->>'usefulLoadMin')::numeric)
    AND (NOT filters ? 'fuelBurnMax' OR a.fuel_burn <= (filters->>'fuelBurnMax')::numeric)
    AND (NOT filters ? 'mtowMin' OR a.mtow >= (filters->>'mtowMin')::numeric)
    AND (NOT filters ? 'mtowMax' OR a.mtow <= (filters->>'mtowMax')::numeric)
    AND (NOT filters ? 'ceilingMin' OR a.service_ceiling >= (filters->>'ceilingMin')::numeric)
    AND (NOT filters ? 'smohMax' OR a.eng_hours <= (filters->>'smohMax')::numeric)
    AND (NOT filters ? 'ownerMaxCount' OR a.owner_count <= (filters->>'ownerMaxCount')::numeric)
    AND (NOT filters ? 'ifrOnly' OR a.ifr)
    AND (NOT filters ? 'glassOnly' OR a.glass_cockpit)
    AND (NOT filters ? 'retractable' OR a.retractable)
    AND (NOT filters ? 'pressurised' OR a.pressurised)
    AND (NOT filters ? 'adsbIn' OR a.adsb_in)
    AND (NOT filters ? 'adsbOut' OR a.adsb_out)
    AND (NOT filters ? 'synVis' OR a.syn_vis)
    AND (NOT filters ? 'deIce' OR a.de_ice)
    AND (NOT filters ? 'airCon' OR a.air_con)
    AND (NOT filters ? 'cargoDoor' OR a.cargo_door)
    AND (NOT filters ? 'parachute' OR a.parachute)
    AND (NOT filters ? 'logbooksComplete' OR a.logbooks_complete)
    AND (NOT filters ? 'hangared' OR a.hangared)
    AND (NOT filters ? 'featuredOnly' OR a.featured)
    AND (NOT filters ? 'tboPctMin' OR a.tbo_remaining >= (filters->>'tboPctMin')::numeric)
    AND ((filters ? 'dealerOnly') = (filters ? 'privateOnly') OR (filters ? 'dealerOnly') = (a.dealer_id IS NOT NULL))
    AND (NOT filters ? 'search' OR a.title ILIKE '%'||(filters->>'search')||'%'
      OR a.manufacturer ILIKE '%'||(filters->>'search')||'%' OR a.model ILIKE '%'||(filters->>'search')||'%')
 ), counted AS (
  SELECT facet,option,count(*) n FROM matched m CROSS JOIN LATERAL (VALUES
    ('categoryCounts',m.category::text),
    ('makeCounts',m.manufacturer::text),
    ('modelCounts',m.model::text),
    ('stateCounts',m.state::text),
    ('countryCounts',m.country::text),
    ('conditionCounts',m.condition::text),
    ('engineCountCounts',m.engine_count::text),
    ('engineTypeCounts',m.engine_type::text),
    ('engineMakeCounts',m.engine_make::text),
    ('avSuiteCounts',m.avionics_suite::text),
    ('autopilotCounts',m.autopilot::text),
    ('damageCounts',m.damage_history::text)
  ) f(facet,option)
  WHERE option IS NOT NULL AND (cardinality(misses)=0 OR misses=ARRAY[facet])
  GROUP BY facet,option
 ), grouped AS (SELECT facet,jsonb_object_agg(option,n) options FROM counted GROUP BY facet)
 SELECT coalesce(jsonb_object_agg(facet,options),'{}') ||
   jsonb_build_object('total',(SELECT count(*) FROM matched WHERE cardinality(misses)=0)) FROM grouped;
$$;
REVOKE ALL ON FUNCTION public.aircraft_facet_counts(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aircraft_facet_counts(jsonb) TO anon,authenticated,service_role;
COMMIT;

-- 2026_12_13_05_delivery.sql
BEGIN;
-- Archive and enqueue together. A provider outage must not lose expiry notices.
CREATE TABLE IF NOT EXISTS public.expiry_notices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 aircraft_id uuid NOT NULL REFERENCES public.aircraft(id) ON DELETE CASCADE,
 expired_at timestamptz NOT NULL,
 UNIQUE (aircraft_id,expired_at)
);
ALTER TABLE public.expiry_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.expiry_notices FROM anon,authenticated;
GRANT ALL ON public.expiry_notices TO service_role;
CREATE OR REPLACE FUNCTION public.fs_expire_batch(cutoff timestamptz) RETURNS integer
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer;
BEGIN
 WITH due AS (
   SELECT id FROM public.aircraft WHERE status='active' AND expires_at<=least(cutoff,now())
   ORDER BY expires_at,id LIMIT 250 FOR UPDATE SKIP LOCKED
 ), expired AS (
   UPDATE public.aircraft a SET status='archived',featured=false FROM due
     WHERE a.id=due.id RETURNING a.id,a.expires_at
 )
 INSERT INTO public.expiry_notices(aircraft_id,expired_at) SELECT * FROM expired ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.fs_expire_batch(timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_expire_batch(timestamptz) TO service_role;
CREATE INDEX IF NOT EXISTS idx_active_expiry ON public.aircraft(expires_at,id) WHERE status='active';

CREATE OR REPLACE FUNCTION public.fs_renew_listing(owner_id uuid,item uuid)
RETURNS public.aircraft LANGUAGE plpgsql SET search_path='' AS $$
DECLARE renewed public.aircraft;
BEGIN
 UPDATE public.aircraft a SET expires_at=a.expires_at+interval '60 days',renewal_reminder_sent_at=NULL
   WHERE a.id=item AND a.user_id=owner_id AND a.status='active'
     AND a.expires_at>now() AND a.expires_at<=now()+interval '7 days'
     AND EXISTS (SELECT FROM public.profiles p WHERE p.id=owner_id AND p.suspended_at IS NULL
       AND (p.account_type IS DISTINCT FROM 'business' OR p.abn_verified_at IS NOT NULL))
   RETURNING a.* INTO STRICT renewed;
 RETURN renewed;
END $$;
REVOKE ALL ON FUNCTION public.fs_renew_listing(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_renew_listing(uuid,uuid) TO service_role;

-- Avoid a row-capped client-side join to check for prior inventory.
CREATE OR REPLACE VIEW public.fs_onboarding WITH (security_barrier=true) AS
 SELECT p.id,p.email,p.full_name,p.created_at,p.onboarding_step_sent
 FROM public.profiles p WHERE p.suspended_at IS NULL AND p.email IS NOT NULL
 AND NOT EXISTS (SELECT FROM public.aircraft a WHERE a.user_id=p.id);
REVOKE ALL ON public.fs_onboarding FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.fs_onboarding TO service_role;
-- PostgreSQL 14 relies on the service-only grants above.
-- From 15 onwards also evaluate base-table RLS with the caller's identity.
DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 150000 THEN
    ALTER VIEW public.fs_onboarding SET (security_invoker=true);
  END IF;
END $$;
COMMIT;

-- 2026_12_13_06_seller_totals.sql
BEGIN;
CREATE OR REPLACE FUNCTION public.fs_seller_totals() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH mine AS (SELECT id,status,view_count,created_at,specs FROM public.aircraft WHERE user_id=(SELECT auth.uid())),
      inbox AS (SELECT e.status FROM public.enquiries e JOIN mine ON mine.id=e.aircraft_id)
 SELECT jsonb_build_object(
   'listings',count(*),'activeListings',count(*) FILTER(WHERE status='active'),
   'pendingListings',count(*) FILTER(WHERE status='pending' AND specs->>'photos_pending' IS DISTINCT FROM 'true'),
   'aged',count(*) FILTER(WHERE status='active' AND created_at<=now()-interval '45 days'),
   'totalViews',coalesce(sum(view_count),0),
   'newEnquiries',(SELECT count(*) FROM inbox WHERE status='new'),
   'open',(SELECT count(*) FROM inbox WHERE status NOT IN ('sold','archived','spam')),
   'messages',(SELECT count(*) FROM inbox WHERE status<>'spam')
 ) FROM mine;
$$;
REVOKE ALL ON FUNCTION public.fs_seller_totals() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fs_seller_totals() TO authenticated;
CREATE INDEX IF NOT EXISTS idx_seller_recent ON public.aircraft(user_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_enquiry_recent ON public.enquiries(aircraft_id,created_at DESC,id);
COMMIT;

-- 2026_12_14_launch_reservations.sql
-- Free launch reservations. The server verifies the user's identity and email.
-- Nothing here creates a public listing. Only the separate, admin-initiated
-- handover after launch can put a reservation into the usual moderation queue.
BEGIN;

CREATE TABLE IF NOT EXISTS public.launch_reservations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object' AND details @> '{"authority":true}'),
  photo_count integer NOT NULL CHECK (photo_count BETWEEN 1 AND 8),
  stage text NOT NULL DEFAULT 'draft' CHECK (stage IN ('draft','reserved','transferred')),
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  free_listing boolean NOT NULL DEFAULT true CHECK (free_listing),
  CHECK ((stage = 'draft') = (submitted_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_launch_seller_stage ON public.launch_reservations(user_id,stage);
CREATE INDEX IF NOT EXISTS idx_launch_reserved ON public.launch_reservations(submitted_at,id)
  WHERE stage = 'reserved';
ALTER TABLE public.launch_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_reservations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.launch_reservations TO service_role;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  VALUES ('launch-photos','launch-photos',false,1900000,ARRAY['image/jpeg']::text[])
ON CONFLICT (id) DO UPDATE SET public=false, file_size_limit=EXCLUDED.file_size_limit,
  allowed_mime_types=EXCLUDED.allowed_mime_types;

-- Deny client operations even on older projects with broad permissive policies.
-- The trusted service uses the Storage API for every file write and deletion.
DROP POLICY IF EXISTS fs_launch_private_objects ON storage.objects;
CREATE POLICY fs_launch_private_objects ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'launch-photos') WITH CHECK (bucket_id <> 'launch-photos');
DROP POLICY IF EXISTS fs_launch_private_bucket ON storage.buckets;
CREATE POLICY fs_launch_private_bucket ON storage.buckets AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (id <> 'launch-photos') WITH CHECK (id <> 'launch-photos');

-- Lock the seller before the reservation, always in that order. This serialises
-- a seller's draft quota and prevents changes to eligibility during submission.
-- Reading optional columns from JSON supports older, pre-hardening profiles.
CREATE OR REPLACE FUNCTION public.fs_launch_check_seller(actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE p jsonb;
BEGIN
  SELECT to_jsonb(s) INTO p FROM public.profiles s WHERE s.id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_required'; END IF;
  IF p->>'suspended_at' IS NOT NULL THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF (p->>'account_type'='business' OR p->>'role'='dealer' OR p->>'is_dealer'='true'
      OR p->>'pending_dealer'='true' OR p->>'dealer_id' IS NOT NULL)
     AND (p->>'abn_verified_at' IS NULL OR nullif(btrim(p->>'abn'),'') IS NULL
          OR lower(coalesce(p->>'abn_status','active')) <> 'active') THEN
    RAISE EXCEPTION 'verification_required';
  END IF;
  RETURN (p->>'dealer_id')::uuid;
END $$;

-- Each item is an immutable submission manifest, including ordered SHA-256
-- digests of the final JPEGs. Resume missing slots only. Edits need a fresh id.
CREATE OR REPLACE FUNCTION public.fs_launch_begin(item uuid, actor uuid, payload jsonb, photos integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  r public.launch_reservations;
  k text;
  n numeric;
BEGIN
  PERFORM public.fs_launch_check_seller(actor);
  IF item IS NULL OR jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_listing';
  END IF;
  IF photos IS NULL OR photos NOT BETWEEN 1 AND 8 OR jsonb_typeof(payload->'photo_hashes') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_photos';
  END IF;
  IF jsonb_array_length(payload->'photo_hashes') <> photos OR EXISTS (
    SELECT FROM jsonb_array_elements(payload->'photo_hashes') h
    WHERE jsonb_typeof(h) <> 'string' OR h #>> '{}' !~ '^[0-9a-f]{64}$'
  ) THEN RAISE EXCEPTION 'invalid_photos'; END IF;

  IF payload - ARRAY['manufacturer','model','year','category','condition','price','state','city',
        'ttaf','eng_hours','rego','description','authority','photo_hashes'] <> '{}'::jsonb
     OR NOT (payload @> '{"authority":true}')
     OR coalesce(payload->>'category','') NOT IN ('Single Engine Piston','Multi Engine Piston',
       'Turboprop','Light Jet','Midsize Jet','Heavy Jet','Helicopter','Gyrocopter','Ultralight',
       'LSA','Warbird','Glider','Amphibious/Seaplane','Drone & eVTOL')
     OR coalesce(payload->>'state','') NOT IN ('NSW','VIC','QLD','WA','SA','TAS','NT','ACT')
     OR coalesce(payload->>'condition','') NOT IN ('New','Pre-Owned','Project/Restoration')
     OR (payload ? 'rego' AND (jsonb_typeof(payload->'rego') <> 'string'
         OR payload->>'rego' !~ '^[A-Za-z0-9-]{0,16}$')) THEN
    RAISE EXCEPTION 'invalid_listing';
  END IF;
  FOREACH k IN ARRAY ARRAY['manufacturer','model','city','description'] LOOP
    IF jsonb_typeof(payload->k) IS DISTINCT FROM 'string'
       OR char_length(btrim(payload->>k,E' \r\n\t')) < (CASE WHEN k='description' THEN 20 ELSE 1 END)
       OR char_length(payload->>k) > (CASE WHEN k='description' THEN 4000 ELSE 80 END) THEN
      RAISE EXCEPTION 'invalid_listing';
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['year','price','ttaf','eng_hours'] LOOP
    CONTINUE WHEN k='eng_hours' AND payload->>k IS NULL;
    IF jsonb_typeof(payload->k) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid_listing'; END IF;
    n := (payload->>k)::numeric;
    IF (k='year' AND (n NOT BETWEEN 1903 AND extract(year FROM CURRENT_DATE)+1 OR n<>trunc(n)))
       OR (k='price' AND (n NOT BETWEEN 1 AND 2000000000 OR n<>trunc(n)))
       OR (k IN ('ttaf','eng_hours') AND (n NOT BETWEEN 0 AND 999999.99 OR n<>trunc(n,2))) THEN
      RAISE EXCEPTION 'invalid_listing';
    END IF;
  END LOOP;

  SELECT * INTO r FROM public.launch_reservations WHERE id=item FOR UPDATE;
  IF FOUND THEN
    IF r.user_id <> actor OR r.details <> payload OR r.photo_count <> photos THEN
      RAISE EXCEPTION 'reservation_conflict';
    END IF;
    RETURN jsonb_build_object('id',item,'stage',r.stage);
  END IF;
  IF EXISTS (SELECT FROM public.aircraft WHERE id=item) THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF (SELECT count(*) FROM public.launch_reservations WHERE user_id=actor AND stage='draft') >= 5 THEN
    RAISE EXCEPTION 'draft_limit';
  END IF;
  INSERT INTO public.launch_reservations(id,user_id,details,photo_count)
    VALUES (item,actor,payload,photos) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  RETURN jsonb_build_object('id',item,'stage','draft');
END $$;

CREATE OR REPLACE FUNCTION public.fs_launch_reserve(item uuid, actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r public.launch_reservations;
BEGIN
  PERFORM public.fs_launch_check_seller(actor);
  SELECT * INTO r FROM public.launch_reservations WHERE id=item AND user_id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF r.stage <> 'draft' THEN RETURN jsonb_build_object('id',item,'stage',r.stage); END IF;
  -- Count alone is insufficient. Each exact slot must match this seller and
  -- item, and carry the digest checked by the server during upload.
  IF EXISTS (
    SELECT FROM generate_series(0,r.photo_count-1) slot WHERE NOT EXISTS (
      SELECT FROM storage.objects o WHERE o.bucket_id='launch-photos'
        AND o.name=actor::text||'/'||item::text||'/'||slot::text
        AND o.metadata->>'mimetype'='image/jpeg'
        AND (o.metadata->>'size')::bigint BETWEEN 1 AND 1900000
        AND o.user_metadata->>'sha256'=r.details->'photo_hashes'->>slot
    )
  ) THEN RAISE EXCEPTION 'photos_incomplete'; END IF;
  UPDATE public.launch_reservations SET stage='reserved',submitted_at=now() WHERE id=item;
  RETURN jsonb_build_object('id',item,'stage','reserved');
END $$;

-- Before any public copy, return only the approved item's photo manifest.
-- The handover rechecks eligibility under the same locks in its own transaction.
CREATE OR REPLACE FUNCTION public.fs_launch_handover_check(item uuid, actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  r public.launch_reservations;
  seller uuid;
BEGIN
  PERFORM FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  SELECT user_id INTO seller FROM public.launch_reservations WHERE id=item;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF actor=seller THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  PERFORM public.fs_launch_check_seller(seller);
  SELECT * INTO r FROM public.launch_reservations WHERE id=item AND user_id=seller FOR UPDATE;
  IF NOT FOUND OR r.stage='draft' THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF r.stage='transferred' THEN RETURN jsonb_build_object('id',item,'stage',r.stage); END IF;
  IF to_regprocedure('public.fs_moderate_listing(uuid,uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'marketplace_not_ready';
  END IF;
  IF EXISTS (SELECT FROM public.aircraft WHERE id=item OR rego=nullif(upper(r.details->>'rego'),'')) THEN
    RAISE EXCEPTION 'aircraft_conflict';
  END IF;
  RETURN jsonb_build_object('id',item,'stage',r.stage,'user_id',seller,'photo_count',r.photo_count,
                            'photo_hashes',r.details->'photo_hashes');
END $$;

-- The offline tool verifies the admin's MFA session, pins the Supabase origin,
-- checks each download and copies it to the public bucket without overwrites.
CREATE OR REPLACE FUNCTION public.fs_launch_handover(item uuid, actor uuid, urls text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  result jsonb;
  r public.launch_reservations;
  seller uuid;
  dealer uuid;
  d jsonb;
  origin text;
  path text;
  slot integer;
BEGIN
  result := public.fs_launch_handover_check(item,actor);
  IF result->>'stage'='transferred' THEN RETURN result; END IF;
  SELECT * INTO STRICT r FROM public.launch_reservations WHERE id=item;
  seller := r.user_id;
  SELECT dealer_id INTO dealer FROM public.profiles WHERE id=seller;
  IF cardinality(urls) IS DISTINCT FROM r.photo_count OR array_ndims(urls) IS DISTINCT FROM 1
     OR array_lower(urls,1) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'invalid_photos'; END IF;
  origin := substring(urls[1] FROM '^https://[a-z0-9-]+[.]supabase[.]co/');
  IF origin IS NULL THEN RAISE EXCEPTION 'invalid_photos'; END IF;
  d := r.details;
  FOR slot IN 0..r.photo_count-1 LOOP
    path := item::text||'/'||slot::text||'.jpg';
    IF urls[slot+1] IS DISTINCT FROM origin||'storage/v1/object/public/aircraft-images/'||path
       OR NOT EXISTS (
         SELECT FROM storage.objects o WHERE o.bucket_id='aircraft-images' AND o.name=path
           AND o.metadata->>'mimetype'='image/jpeg'
           AND (o.metadata->>'size')::bigint BETWEEN 1 AND 1900000
           AND o.user_metadata->>'sha256'=d->'photo_hashes'->>slot
       ) THEN RAISE EXCEPTION 'invalid_photos'; END IF;
  END LOOP;

  -- Derive ownership and dealership from the current profile, never payload.
  -- No on-conflict update here. A colliding aircraft must remain untouched.
  INSERT INTO public.aircraft(id,user_id,dealer_id,title,manufacturer,model,year,category,condition,
      price,state,city,ttaf,eng_hours,rego,description,images,status,featured)
    VALUES(item,seller,dealer,concat_ws(' ',d->>'year',d->>'manufacturer',d->>'model'),
      d->>'manufacturer',d->>'model',(d->>'year')::numeric::integer,d->>'category',d->>'condition',
      (d->>'price')::numeric::integer,d->>'state',d->>'city',(d->>'ttaf')::numeric,
      (d->>'eng_hours')::numeric,nullif(upper(d->>'rego'),''),d->>'description',urls,'pending',false);
  UPDATE public.launch_reservations SET stage='transferred' WHERE id=item;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,before,after)
    VALUES(actor,'listing.launch_handover','aircraft',item,'{"stage":"reserved"}',
           '{"stage":"transferred","status":"pending","free_listing":true}');
  INSERT INTO public.notifications(user_id,type,title,body,link)
    VALUES(seller,'system','Free listing submitted for review',
           concat_ws(' ',d->>'manufacturer',d->>'model')||' is in the moderation queue.','/dashboard');
  RETURN jsonb_build_object('id',item,'stage','transferred');
END $$;

REVOKE ALL ON FUNCTION public.fs_launch_check_seller(uuid), public.fs_launch_begin(uuid,uuid,jsonb,integer),
  public.fs_launch_reserve(uuid,uuid), public.fs_launch_handover_check(uuid,uuid), public.fs_launch_handover(uuid,uuid,text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fs_launch_check_seller(uuid), public.fs_launch_begin(uuid,uuid,jsonb,integer),
  public.fs_launch_reserve(uuid,uuid), public.fs_launch_handover_check(uuid,uuid), public.fs_launch_handover(uuid,uuid,text[]) TO service_role;
COMMIT;

-- BEGIN FlightSales controlled release
-- Apply after hardening, moderation and reservations. The first state is closed.
-- The public switch is not callable via PostgREST, even with a service key.
BEGIN;
CREATE TABLE IF NOT EXISTS public.market_release (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  is_open boolean NOT NULL DEFAULT false,
  first_opened_at timestamptz,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT is_open OR first_opened_at IS NOT NULL)
);
ALTER TABLE public.market_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.market_release FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.market_release(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.fs_market_open() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.market_release WHERE singleton AND is_open)
$$;
REVOKE ALL ON FUNCTION public.fs_market_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fs_market_open() TO anon,authenticated,service_role;
DROP POLICY IF EXISTS fs_private_market ON public.aircraft;
CREATE POLICY fs_private_market ON public.aircraft AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING ((SELECT public.fs_market_open()) OR user_id=(SELECT auth.uid()) OR (SELECT public.fs_is_admin()));

ALTER TABLE public.launch_reservations
  ADD COLUMN IF NOT EXISTS review_state text NOT NULL DEFAULT 'pending'
    CHECK (review_state IN ('pending','approved','rejected','withdrawn','sold')),
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_note text,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS authentic boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS revision_of uuid REFERENCES public.launch_reservations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS fs_intake_review_queue ON public.launch_reservations(review_state,submitted_at,id)
  WHERE stage='reserved';
CREATE INDEX IF NOT EXISTS fs_intake_rego ON public.launch_reservations
  ((regexp_replace(upper(details->>'rego'),'[^A-Z0-9]','','g'))) WHERE stage='reserved';
CREATE TABLE IF NOT EXISTS public.launch_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, item uuid NOT NULL, actor uuid NOT NULL,
  event text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.launch_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_history FROM PUBLIC,anon,authenticated,service_role;
GRANT INSERT,SELECT ON public.launch_history TO service_role;

CREATE OR REPLACE FUNCTION public.fs_intake_event() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  -- The release takes a conflicting lock on the reservations table. No
  -- UPDATE privilege on the singleton is necessary for the service role.
  IF TG_OP='UPDATE' AND OLD.stage<>'draft' AND
      (NEW.id,NEW.user_id,NEW.details,NEW.photo_count,NEW.submitted_at,NEW.is_test)
      IS DISTINCT FROM (OLD.id,OLD.user_id,OLD.details,OLD.photo_count,OLD.submitted_at,OLD.is_test) THEN
    RAISE EXCEPTION 'manifest_immutable';
  END IF;
  IF EXISTS(SELECT FROM public.market_release WHERE first_opened_at IS NOT NULL) THEN
    IF TG_OP='INSERT' AND NOT EXISTS (
      SELECT FROM public.launch_reservations WHERE user_id=NEW.user_id AND stage='reserved'
        AND review_state IN ('pending','approved','rejected') AND NOT is_test
    ) THEN RAISE EXCEPTION 'intake_closed'; END IF;
    IF TG_OP='UPDATE' AND OLD.stage='draft' AND NEW.stage='reserved' AND NEW.revision_of IS NULL THEN
      RAISE EXCEPTION 'intake_closed';
    END IF;
  END IF;
  IF NEW.stage='reserved' AND OLD.stage='draft' THEN
    IF nullif(NEW.details->>'rego','') IS NOT NULL AND EXISTS (
      SELECT FROM public.launch_reservations other WHERE other.user_id=NEW.user_id AND other.id<>NEW.id
        AND other.stage='reserved' AND other.review_state IN ('pending','approved','rejected')
        AND regexp_replace(upper(other.details->>'rego'),'[^A-Z0-9]','','g') =
            regexp_replace(upper(NEW.details->>'rego'),'[^A-Z0-9]','','g')
    ) THEN RAISE EXCEPTION 'duplicate_registration'; END IF;
    INSERT INTO public.launch_history(item,actor,event) VALUES(NEW.id,NEW.user_id,'submitted');
  END IF;
  RETURN NEW;
END $$;
-- The guard can read only the release state. No API role can write it.
GRANT SELECT ON public.market_release TO service_role;
REVOKE ALL ON FUNCTION public.fs_intake_event() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS fs_intake_event_trigger ON public.launch_reservations;
CREATE TRIGGER fs_intake_event_trigger BEFORE INSERT OR UPDATE ON public.launch_reservations
  FOR EACH ROW EXECUTE FUNCTION public.fs_intake_event();

-- A missing ABN status must never grant eligibility to a linked dealer.
CREATE OR REPLACE FUNCTION public.fs_launch_check_seller(actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE p jsonb;
BEGIN
  SELECT to_jsonb(s) INTO p FROM public.profiles s WHERE s.id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_required'; END IF;
  IF p->>'suspended_at' IS NOT NULL THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF (p->>'account_type'='business' OR p->>'role'='dealer' OR p->>'is_dealer'='true'
      OR p->>'pending_dealer'='true' OR p->>'dealer_id' IS NOT NULL)
     AND (p->>'abn_verified_at' IS NULL OR nullif(btrim(p->>'abn'),'') IS NULL
          OR lower(coalesce(p->>'abn_status','')) <> 'active') THEN
    RAISE EXCEPTION 'verification_required';
  END IF;
  RETURN (p->>'dealer_id')::uuid;
END $$;

-- Keep the immutable manifest and retry protocol. Only recent failed uploads
-- occupy a slot. Old private objects remain available for authorised recovery.
CREATE OR REPLACE FUNCTION public.fs_launch_begin(item uuid, actor uuid, payload jsonb, photos integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  r public.launch_reservations;
  k text;
  n numeric;
BEGIN
  PERFORM public.fs_launch_check_seller(actor);
  IF item IS NULL OR jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_listing';
  END IF;
  IF photos IS NULL OR photos NOT BETWEEN 1 AND 8 OR jsonb_typeof(payload->'photo_hashes') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_photos';
  END IF;
  IF jsonb_array_length(payload->'photo_hashes') <> photos OR EXISTS (
    SELECT FROM jsonb_array_elements(payload->'photo_hashes') h
    WHERE jsonb_typeof(h) <> 'string' OR h #>> '{}' !~ '^[0-9a-f]{64}$'
  ) THEN RAISE EXCEPTION 'invalid_photos'; END IF;

  IF payload - ARRAY['manufacturer','model','year','category','condition','price','state','city',
        'ttaf','eng_hours','rego','description','authority','photo_hashes'] <> '{}'::jsonb
     OR NOT (payload @> '{"authority":true}')
     OR coalesce(payload->>'category','') NOT IN ('Single Engine Piston','Multi Engine Piston',
       'Turboprop','Light Jet','Midsize Jet','Heavy Jet','Helicopter','Gyrocopter','Ultralight',
       'LSA','Warbird','Glider','Amphibious/Seaplane','Drone & eVTOL')
     OR coalesce(payload->>'state','') NOT IN ('NSW','VIC','QLD','WA','SA','TAS','NT','ACT')
     OR coalesce(payload->>'condition','') NOT IN ('New','Pre-Owned','Project/Restoration')
     OR (payload ? 'rego' AND (jsonb_typeof(payload->'rego') <> 'string'
         OR payload->>'rego' !~ '^[A-Za-z0-9-]{0,16}$')) THEN
    RAISE EXCEPTION 'invalid_listing';
  END IF;
  FOREACH k IN ARRAY ARRAY['manufacturer','model','city','description'] LOOP
    IF jsonb_typeof(payload->k) IS DISTINCT FROM 'string'
       OR char_length(btrim(payload->>k,E' \r\n\t')) < (CASE WHEN k='description' THEN 20 ELSE 1 END)
       OR char_length(payload->>k) > (CASE WHEN k='description' THEN 4000 ELSE 80 END) THEN
      RAISE EXCEPTION 'invalid_listing';
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['year','price','ttaf','eng_hours'] LOOP
    CONTINUE WHEN k='eng_hours' AND payload->>k IS NULL;
    IF jsonb_typeof(payload->k) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid_listing'; END IF;
    n := (payload->>k)::numeric;
    IF (k='year' AND (n NOT BETWEEN 1903 AND extract(year FROM CURRENT_DATE)+1 OR n<>trunc(n)))
       OR (k='price' AND (n NOT BETWEEN 1 AND 2000000000 OR n<>trunc(n)))
       OR (k IN ('ttaf','eng_hours') AND (n NOT BETWEEN 0 AND 999999.99 OR n<>trunc(n,2))) THEN
      RAISE EXCEPTION 'invalid_listing';
    END IF;
  END LOOP;

  SELECT * INTO r FROM public.launch_reservations WHERE id=item FOR UPDATE;
  IF FOUND THEN
    IF r.user_id <> actor OR r.details <> payload OR r.photo_count <> photos THEN
      RAISE EXCEPTION 'reservation_conflict';
    END IF;
    RETURN jsonb_build_object('id',item,'stage',r.stage);
  END IF;
  IF EXISTS (SELECT FROM public.aircraft WHERE id=item) THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF (SELECT count(*) FROM public.launch_reservations WHERE user_id=actor AND stage='draft' AND created_at>now()-interval '24 hours') >= 5 THEN
    RAISE EXCEPTION 'draft_limit';
  END IF;
  INSERT INTO public.launch_reservations(id,user_id,details,photo_count)
    VALUES (item,actor,payload,photos) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  RETURN jsonb_build_object('id',item,'stage','draft');
END $$;

REVOKE ALL ON FUNCTION public.fs_launch_handover_check(uuid,uuid),public.fs_launch_handover(uuid,uuid,text[])
  FROM PUBLIC,anon,authenticated,service_role;

-- One attestation covers a human check of authority, photos, real unique
-- airframe, condition, registration, current availability and contact details.
CREATE OR REPLACE FUNCTION public.fs_intake_review(item uuid, actor uuid, decision text,
    note text DEFAULT NULL, attest boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r public.launch_reservations; accepted boolean := decision='approved';
BEGIN
  IF decision IS NULL OR decision NOT IN ('approved','rejected') OR
    (accepted AND attest IS DISTINCT FROM true) OR
    (NOT accepted AND coalesce(length(btrim(note)),0) NOT BETWEEN 5 AND 500) THEN
    RAISE EXCEPTION 'invalid_decision';
  END IF;
  PERFORM FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  SELECT * INTO r FROM public.launch_reservations WHERE id=item AND (stage='reserved' OR
    (stage='transferred' AND authentic AND NOT public.fs_market_open() AND accepted)) FOR UPDATE;
  IF NOT FOUND OR r.user_id=actor OR r.review_state NOT IN ('pending','approved')
     OR (accepted AND (r.is_test OR coalesce(r.details->>'rego','') !~* '^[A-Z0-9-]{3,16}$')) THEN
    RAISE EXCEPTION 'reservation_conflict';
  END IF;
  UPDATE public.launch_reservations SET review_state=decision,reviewed_by=actor,reviewed_at=now(),
    confirmed_at=NULL,authentic=accepted,review_note=CASE WHEN NOT accepted THEN btrim(note) END WHERE id=item;
  INSERT INTO public.launch_history(item,actor,event) VALUES(item,actor,decision);
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,before,after)
    VALUES(actor,'launch.'||decision,'launch_reservation',item,
      jsonb_build_object('state',r.review_state),jsonb_build_object('state',decision,'attested',accepted));
  INSERT INTO public.notifications(user_id,type,title,body,link)
    VALUES(r.user_id,'system',CASE WHEN accepted THEN 'Launch listing approved' ELSE 'Changes requested' END,
      CASE WHEN accepted AND public.fs_market_open() THEN 'Confirm availability to publish your aircraft.' WHEN accepted THEN 'Please confirm availability before launch.' ELSE btrim(note) END,'/list.html');
  RETURN jsonb_build_object('id',item,'review_state',decision);
END $$;

CREATE OR REPLACE FUNCTION public.fs_intake_manage(item uuid, actor uuid, operation text, replacement uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r public.launch_reservations; outcome text;
BEGIN
  IF operation IS NULL OR operation NOT IN ('withdraw','sold','confirm','replace') THEN
    RAISE EXCEPTION 'invalid_request';
  END IF;
  IF operation IN ('confirm','replace') THEN PERFORM public.fs_launch_check_seller(actor); END IF;
  SELECT * INTO r FROM public.launch_reservations WHERE id=item AND user_id=actor AND (stage='reserved' OR
    (stage='transferred' AND operation='confirm' AND NOT public.fs_market_open())) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF operation='replace' AND r.review_state='withdrawn' AND EXISTS (
    SELECT FROM public.launch_reservations WHERE id=replacement AND user_id=actor AND stage='reserved' AND revision_of=item AND review_state IN ('pending','approved','rejected')
  ) THEN RETURN jsonb_build_object('id',item,'review_state','withdrawn'); END IF;
  IF r.review_state IN ('sold','withdrawn') THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF operation='confirm' THEN
    IF r.review_state<>'approved' OR NOT r.authentic THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
    UPDATE public.launch_reservations SET confirmed_at=now() WHERE id=item;
    outcome:='approved';
    IF public.fs_market_open() AND r.stage='reserved' THEN
      PERFORM public.fs_publish_confirmed(item);
    END IF;
  ELSE
    IF operation='replace' THEN
      -- A failed file check rolls back the change to the old listing too.
      UPDATE public.launch_reservations SET review_state='withdrawn',authentic=false,confirmed_at=NULL WHERE id=item;
      UPDATE public.launch_reservations SET revision_of=item WHERE id=replacement AND user_id=actor AND id<>item
        AND stage='draft' AND review_state='pending' AND revision_of IS NULL AND created_at>=r.submitted_at AND NOT is_test;
      IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
      PERFORM public.fs_launch_reserve(replacement,actor);
    END IF;
    outcome:=CASE WHEN operation='sold' THEN 'sold' ELSE 'withdrawn' END;
    UPDATE public.launch_reservations SET review_state=outcome,confirmed_at=NULL,authentic=false WHERE id=item;
  END IF;
  INSERT INTO public.launch_history(item,actor,event) VALUES(item,actor,operation);
  RETURN jsonb_build_object('id',item,'review_state',outcome);
END $$;
REVOKE ALL ON FUNCTION public.fs_intake_manage(uuid,uuid,text,uuid),public.fs_intake_review(uuid,uuid,text,text,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_intake_manage(uuid,uuid,text,uuid),public.fs_intake_review(uuid,uuid,text,text,boolean)
  TO service_role;

-- No user identity details in the aggregate. Exclude both sides of a collision
-- until an operator resolves the duplicate. Compare across verified sellers.
CREATE OR REPLACE VIEW public.fs_intake_quality WITH (security_barrier=true) AS
WITH candidates AS (
  SELECT r.*,regexp_replace(upper(r.details->>'rego'),'[^A-Z0-9]','','g') AS mark
  FROM public.launch_reservations r WHERE (r.stage='reserved' OR (r.stage='transferred' AND r.authentic))
    AND NOT r.is_test
    AND r.review_state IN ('pending','approved')
), marks AS (
  SELECT mark,count(*) AS n FROM candidates GROUP BY mark
), photos AS (
  SELECT h.hash,count(DISTINCT c.id) AS n FROM candidates c
    CROSS JOIN LATERAL jsonb_array_elements_text(c.details->'photo_hashes') h(hash) GROUP BY h.hash
)
SELECT c.id,c.user_id,c.review_state,c.confirmed_at,c.reviewed_at,c.reviewed_by,c.mark,
CASE
  WHEN coalesce(length(c.mark),0)<3 THEN 'missing_registration'
  WHEN c.stage='transferred' AND NOT EXISTS (
    SELECT FROM public.aircraft a WHERE a.id=c.id AND a.user_id=c.user_id AND a.status='active'
      AND a.expires_at>now() AND a.dealer_id IS NOT DISTINCT FROM p.dealer_id
      AND (a.manufacturer,a.model,a.year,a.price,a.category,a.condition,a.state,a.city,a.ttaf,a.eng_hours,
        a.rego,a.description) IS NOT DISTINCT FROM (c.details->>'manufacturer',c.details->>'model',
        (c.details->>'year')::integer,(c.details->>'price')::integer,c.details->>'category',c.details->>'condition',
        c.details->>'state',c.details->>'city',(c.details->>'ttaf')::numeric,(c.details->>'eng_hours')::numeric,
        upper(c.details->>'rego'),c.details->>'description')
      AND a.images=ARRAY(SELECT '/api/launch-photo/'||c.id::text||'/'||i FROM generate_series(0,c.photo_count-1) i)
  ) THEN 'listing_changed'
  WHEN m.n>1 OR EXISTS (SELECT FROM photos x WHERE x.n>1 AND (c.details->'photo_hashes') ? x.hash)
    OR EXISTS (SELECT FROM public.aircraft a WHERE (a.id=c.id AND c.stage<>'transferred') OR
       (a.id<>c.id AND regexp_replace(upper(a.rego),'[^A-Z0-9]','','g')=c.mark)) THEN 'duplicate'
  WHEN c.review_state<>'approved' OR NOT c.authentic OR c.reviewed_by=c.user_id OR c.reviewed_at IS NULL
    OR c.reviewed_at<now()-interval '30 days' OR c.reviewed_at>now() OR reviewer.id IS NULL THEN 'review_required'
  WHEN c.confirmed_at IS NULL OR c.confirmed_at<c.reviewed_at OR c.confirmed_at<now()-interval '48 hours'
    OR c.confirmed_at>now() THEN 'reconfirm'
  WHEN u.email_confirmed_at IS NULL OR u.email IS NULL OR p.suspended_at IS NOT NULL OR p.role='admin'
    OR ((p.account_type='business' OR p.role='dealer' OR p.is_dealer OR p.pending_dealer OR p.dealer_id IS NOT NULL) AND (p.abn_verified_at IS NULL OR nullif(trim(p.abn),'') IS NULL
        OR lower(coalesce(p.abn_status,''))<>'active')) THEN 'seller_ineligible'
  WHEN NOT c.free_listing OR c.details->'authority' IS DISTINCT FROM 'true'::jsonb OR
    NOT (c.details ?& ARRAY['year','manufacturer','model','category','state','city','condition','price','ttaf','description'])
    OR char_length(trim(c.details->>'description'))<20 THEN 'incomplete'
  WHEN jsonb_array_length(c.details->'photo_hashes') IS DISTINCT FROM c.photo_count OR EXISTS (
    SELECT FROM generate_series(0,c.photo_count-1) slot WHERE NOT EXISTS (
      SELECT FROM storage.objects o WHERE o.bucket_id='launch-photos'
        AND o.name=c.user_id::text||'/'||c.id::text||'/'||slot::text AND o.metadata->>'mimetype'='image/jpeg'
        AND (o.metadata->>'size')::bigint BETWEEN 1 AND 1900000
        AND o.user_metadata->>'sha256'=c.details->'photo_hashes'->>slot
    )) THEN 'photo_check'
  ELSE 'eligible' END AS outcome,
  encode(sha256(convert_to(jsonb_build_array(c.id,c.user_id,c.details,c.photo_count,c.reviewed_by,
    extract(epoch FROM c.reviewed_at),extract(epoch FROM c.confirmed_at),p.dealer_id,p.abn_verified_at AT TIME ZONE 'UTC')::text,'UTF8')),'hex') AS fingerprint
FROM candidates c LEFT JOIN marks m ON m.mark=c.mark
JOIN public.profiles p ON p.id=c.user_id JOIN auth.users u ON u.id=p.id
LEFT JOIN public.profiles reviewer ON reviewer.id=c.reviewed_by AND reviewer.role='admin' AND reviewer.suspended_at IS NULL;

CREATE OR REPLACE VIEW public.fs_intake_progress WITH (security_barrier=true) AS
SELECT count(*) FILTER(WHERE outcome='eligible') AS qualifying_aircraft,
  count(DISTINCT user_id) FILTER(WHERE outcome='eligible') AS qualifying_sellers,
  count(*) AS in_pipeline,
  count(*) FILTER(WHERE outcome='duplicate') AS conflicts,
  count(*) FILTER(WHERE outcome='reconfirm') AS awaiting_confirmation,
  count(*) FILTER(WHERE outcome='review_required') AS awaiting_review,
  encode(sha256(convert_to(string_agg(fingerprint,',' ORDER BY id) FILTER(WHERE outcome='eligible'),'UTF8')),'hex') AS inventory_snapshot
FROM public.fs_intake_quality;
REVOKE ALL ON public.fs_intake_quality,public.fs_intake_progress FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.fs_intake_quality,public.fs_intake_progress TO service_role;

-- Persist evidence of the explicit owner decision outside the API roles.
-- The database can bind a decision to a snapshot. The operator and witness
-- must verify the owner's actual signed direction and deployment independently.
CREATE TABLE IF NOT EXISTS public.release_decisions (
  reference text PRIMARY KEY CHECK (char_length(trim(reference)) BETWEEN 8 AND 120),
  snapshot text NOT NULL CHECK (snapshot ~ '^[a-f0-9]{64}$'),
  candidate text NOT NULL CHECK (candidate ~ '^[a-f0-9]{40}$'),
  authorised_by uuid NOT NULL REFERENCES public.profiles(id),
  approved_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz
);
ALTER TABLE public.release_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.release_decisions FROM PUBLIC,anon,authenticated,service_role;

-- Same insert handles the initial batch and an individually reconfirmed late
-- reservation. A service caller can only transfer after the market is open.
CREATE OR REPLACE FUNCTION public.fs_publish_confirmed(target uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE total bigint;
BEGIN
  IF current_user='service_role' AND (target IS NULL OR NOT public.fs_market_open()) THEN
    RAISE EXCEPTION 'market_closed';
  END IF;
    WITH qualifying AS (
      SELECT q.id,q.user_id,p.dealer_id,r.details d,r.photo_count FROM public.fs_intake_quality q
      JOIN public.launch_reservations r ON r.id=q.id JOIN public.profiles p ON p.id=q.user_id
      WHERE q.outcome='eligible' AND r.stage='reserved' AND (target IS NULL OR r.id=target)
    ), published AS (
    INSERT INTO public.aircraft(id,user_id,dealer_id,title,manufacturer,model,year,category,condition,
      price,state,city,ttaf,eng_hours,rego,description,images,status,featured,expires_at)
    SELECT id,user_id,dealer_id,concat_ws(' ',d->>'year',d->>'manufacturer',d->>'model'),
      d->>'manufacturer',d->>'model',(d->>'year')::integer,d->>'category',d->>'condition',
      (d->>'price')::integer,d->>'state',d->>'city',(d->>'ttaf')::numeric,(d->>'eng_hours')::numeric,
      upper(d->>'rego'),d->>'description',
      ARRAY(SELECT '/api/launch-photo/'||id::text||'/'||i FROM generate_series(0,photo_count-1) i),
      'active',false,now()+interval '60 days' FROM qualifying
      RETURNING id,user_id
    )
    UPDATE public.launch_reservations r SET stage='transferred' FROM published a
      WHERE r.id=a.id AND r.user_id=a.user_id AND r.stage='reserved';
    GET DIAGNOSTICS total=ROW_COUNT;
    IF target IS NOT NULL AND total<>1 THEN RAISE EXCEPTION 'inventory_changed'; END IF;
    RETURN total;
END $$;
REVOKE ALL ON FUNCTION public.fs_publish_confirmed(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_publish_confirmed(uuid) TO service_role;

-- Postgres operator only. An out-of-band owner decision must be recorded and
-- tied to the exact revalidated inventory snapshot. Opening publishes the same
-- IDs in one transaction. Photos stay private behind a gated image endpoint.
CREATE OR REPLACE FUNCTION public.fs_change_release(actor uuid, open_market boolean, owner_decision text, snapshot text, candidate text DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE previous public.market_release; stats record; total bigint:=0;
BEGIN
  IF open_market IS NULL OR coalesce(length(btrim(owner_decision)),0) NOT BETWEEN 8 AND 120 THEN
    RAISE EXCEPTION 'decision_reference_required';
  END IF;
  IF NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL) THEN
    RAISE EXCEPTION 'invalid_admin';
  END IF;
  LOCK TABLE public.launch_reservations,public.aircraft IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO STRICT previous FROM public.market_release WHERE singleton FOR UPDATE;
  IF previous.is_open=open_market THEN RAISE EXCEPTION 'release_unchanged'; END IF;
  IF open_market AND previous.first_opened_at IS NULL THEN
    PERFORM FROM public.profiles p JOIN auth.users u ON u.id=p.id
      WHERE EXISTS (SELECT FROM public.launch_reservations r WHERE r.user_id=p.id OR r.reviewed_by=p.id)
      FOR SHARE OF p,u;
    PERFORM FROM storage.objects WHERE bucket_id='launch-photos' FOR SHARE;
    SELECT * INTO stats FROM public.fs_intake_progress;
    IF stats.qualifying_aircraft<100 THEN RAISE EXCEPTION 'minimum_inventory_required'; END IF;
    IF snapshot IS DISTINCT FROM stats.inventory_snapshot THEN RAISE EXCEPTION 'inventory_changed'; END IF;
    IF EXISTS (SELECT FROM public.aircraft WHERE status IN ('active','sold')) THEN
      RAISE EXCEPTION 'review_existing_inventory';
    END IF;
    total:=public.fs_publish_confirmed(NULL);
    IF total<>stats.qualifying_aircraft THEN RAISE EXCEPTION 'inventory_changed'; END IF;
  ELSIF open_market THEN
    PERFORM FROM public.profiles p JOIN auth.users u ON u.id=p.id
      WHERE EXISTS (SELECT FROM public.launch_reservations r WHERE r.user_id=p.id OR r.reviewed_by=p.id)
      FOR SHARE OF p,u;
    PERFORM FROM storage.objects WHERE bucket_id='launch-photos' FOR SHARE;
    SELECT * INTO stats FROM public.fs_intake_progress;
    IF stats.qualifying_aircraft<100 OR stats.inventory_snapshot IS DISTINCT FROM snapshot THEN
      RAISE EXCEPTION 'fresh_approval_required';
    END IF;
    IF EXISTS (SELECT FROM public.aircraft a WHERE a.status='active' AND NOT EXISTS (
       SELECT FROM public.fs_intake_quality q WHERE q.id=a.id AND q.outcome='eligible'
    )) THEN RAISE EXCEPTION 'review_existing_inventory'; END IF;
    PERFORM public.fs_publish_confirmed(NULL);
    total:=stats.qualifying_aircraft;
  END IF;
  IF open_market THEN
    UPDATE public.release_decisions d SET used_at=now() WHERE d.reference=owner_decision
      AND d.snapshot=fs_change_release.snapshot AND d.candidate=fs_change_release.candidate
      AND d.authorised_by=actor AND d.used_at IS NULL AND d.approved_at<=now()
      AND d.approved_at>=now()-interval '30 minutes';
    IF NOT FOUND THEN RAISE EXCEPTION 'owner_approval_required'; END IF;
  END IF;
  UPDATE public.market_release SET is_open=open_market,changed_at=now(),
    first_opened_at=CASE WHEN open_market THEN coalesce(first_opened_at,now()) ELSE first_opened_at END
    WHERE singleton;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,after)
    VALUES(actor,CASE WHEN open_market THEN 'market.open' ELSE 'market.close' END,'market_release',actor,
      jsonb_build_object('decision',btrim(owner_decision),'count',total,'snapshot',snapshot));
  RETURN total;
END $$;
REVOKE ALL ON FUNCTION public.fs_change_release(uuid,boolean,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;

-- Requires 2026_12_15_launch_control.sql. No auth user, profile or aircraft.
BEGIN;
CREATE TABLE IF NOT EXISTS public.buyer_alerts (
  email_hash text PRIMARY KEY CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  email text CHECK (email = lower(btrim(email)) AND length(email) <= 254
    AND email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    AND email_hash = encode(sha256(convert_to(email,'UTF8')),'hex')),
  suppressed_at timestamptz,
  suppression_reason text CHECK (suppression_reason IN ('unsubscribe','manual','complaint','bounce')),
  is_test boolean NOT NULL DEFAULT false,
  CHECK ((suppressed_at IS NULL) = (email IS NOT NULL)),
  CHECK ((suppressed_at IS NULL) = (suppression_reason IS NULL))
);
-- Preserve withdrawal rights across retries, even if confirmation has expired.
CREATE TABLE IF NOT EXISTS public.buyer_alert_requests (
  confirm_hash text PRIMARY KEY CHECK (confirm_hash ~ '^[0-9a-f]{64}$'),
  unsubscribe_hash text NOT NULL UNIQUE CHECK (unsubscribe_hash ~ '^[0-9a-f]{64}$' AND unsubscribe_hash <> confirm_hash),
  email_hash text NOT NULL REFERENCES public.buyer_alerts(email_hash),
  source text NOT NULL CHECK (source IN ('plane_sales','aus_flying','light_aircraft','aviation_trader',
    'aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral','search','direct')),
  consent_version text NOT NULL CHECK (consent_version='buyer-launch-v1'),
  requested_at timestamptz NOT NULL DEFAULT now(),
  provider_id text UNIQUE CHECK (provider_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  confirmed_at timestamptz CHECK (confirmed_at >= requested_at AND confirmed_at < requested_at + interval '24 hours')
);
CREATE INDEX IF NOT EXISTS fs_buyer_recent ON public.buyer_alert_requests(email_hash,requested_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS fs_buyer_confirmed ON public.buyer_alert_requests(email_hash)
  WHERE confirmed_at IS NOT NULL;
ALTER TABLE public.buyer_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_alert_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.buyer_alerts, public.buyer_alert_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fs_buyer_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL)
$$;

CREATE OR REPLACE FUNCTION public.fs_buyer_request(address text, channel text, consent text, proof text, withdrawal text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  normalised text := lower(btrim(address));
  fingerprint text := encode(sha256(convert_to(normalised,'UTF8')),'hex');
BEGIN
  PERFORM FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'intake_closed'; END IF;
  -- Serialise a new request with a provider hold even before a buyer row exists.
  PERFORM pg_advisory_xact_lock(hashtextextended(fingerprint,0));
  IF EXISTS (SELECT FROM public.email_suppressions s
    WHERE s.email_hash=fingerprint AND s.scope IN ('all','promotions')) THEN RETURN false; END IF;
  INSERT INTO public.buyer_alerts(email_hash,email) VALUES(fingerprint,normalised)
    ON CONFLICT (email_hash) DO NOTHING;
  -- Serialise requests, confirmation and suppression for one mailbox.
  PERFORM FROM public.buyer_alerts WHERE email_hash=fingerprint AND suppressed_at IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (
    SELECT FROM public.buyer_alert_requests WHERE email_hash=fingerprint
    AND (confirmed_at IS NOT NULL OR requested_at > now() - interval '10 minutes')
  ) THEN RETURN false; END IF;
  INSERT INTO public.buyer_alert_requests(confirm_hash,unsubscribe_hash,email_hash,source,consent_version)
    VALUES(proof,withdrawal,fingerprint,channel,consent);
  RETURN true;
END $$;

-- Provider acceptance is evidence of hand-off, not inbox delivery. Possession
-- of the random emailed token still works if the acceptance callback was lost.
CREATE OR REPLACE FUNCTION public.fs_buyer_sent(proof text, receipt text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.buyer_alert_requests SET provider_id=receipt
    WHERE confirm_hash=proof AND receipt IS NOT NULL AND (provider_id IS NULL OR provider_id=receipt);
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.fs_buyer_confirm(proof text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE fingerprint text;
BEGIN
  PERFORM FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT email_hash INTO fingerprint FROM public.buyer_alert_requests WHERE confirm_hash=proof
    AND requested_at <= now() AND requested_at > now() - interval '24 hours';
  PERFORM FROM public.buyer_alerts WHERE email_hash=fingerprint AND suppressed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM public.buyer_alert_requests WHERE email_hash=fingerprint AND confirmed_at IS NOT NULL)
    THEN RETURN false; END IF;
  UPDATE public.buyer_alert_requests SET confirmed_at=now() WHERE confirm_hash=proof;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.fs_buyer_unsubscribe(proof text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE fingerprint text;
BEGIN
  SELECT email_hash INTO fingerprint FROM public.buyer_alert_requests WHERE unsubscribe_hash=proof;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.buyer_alerts SET email=NULL, suppressed_at=now(), suppression_reason='unsubscribe'
    WHERE email_hash=fingerprint AND suppressed_at IS NULL;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.fs_buyer_ready(), public.fs_buyer_request(text,text,text,text,text),
  public.fs_buyer_sent(text,text), public.fs_buyer_confirm(text), public.fs_buyer_unsubscribe(text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_buyer_ready(), public.fs_buyer_request(text,text,text,text,text),
  public.fs_buyer_sent(text,text), public.fs_buyer_confirm(text), public.fs_buyer_unsubscribe(text)
  TO service_role;
COMMIT;

-- Apply after launch control. An active partner record alone is insufficient
-- for publication or transfer. No recipient is authorised by this migration.
BEGIN;
CREATE TABLE IF NOT EXISTS public.affiliate_authorisations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  affiliate_id uuid NOT NULL REFERENCES public.affiliates(id) ON DELETE RESTRICT,
  decision_ref text NOT NULL CHECK (btrim(decision_ref) <> ''),
  disclosure text NOT NULL CHECK (btrim(disclosure) <> ''),
  approved_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > approved_at),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS fs_current_authorisation
  ON public.affiliate_authorisations(affiliate_id) WHERE revoked_at IS NULL;
ALTER TABLE public.affiliate_authorisations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.affiliate_authorisations FROM PUBLIC,anon,authenticated,service_role;

-- The SQL operator records owner approval against the reviewed identity,
-- destination, eligibility and disclosure. Any edit requires fresh approval.
CREATE OR REPLACE FUNCTION public.fs_revoke_referral() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.affiliate_authorisations SET revoked_at=clock_timestamp()
    WHERE affiliate_id=OLD.id AND revoked_at IS NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_revoke_referral() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_revoke_referral ON public.affiliates;
CREATE TRIGGER fs_revoke_referral AFTER UPDATE ON public.affiliates
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION public.fs_revoke_referral();

CREATE OR REPLACE VIEW public.affiliates_public AS
  SELECT a.id,a.slug,a.name,a.type,a.logo_url,a.website_url,a.description,a.cta_text,
    a.min_listing_price,a.max_listing_price,a.categories,a.states,a.display_priority,
    r.id AS authorisation_id,r.disclosure
  FROM public.affiliates a JOIN public.affiliate_authorisations r ON r.affiliate_id=a.id
  WHERE a.status='active' AND r.revoked_at IS NULL AND r.approved_at<=now() AND r.expires_at>now()
    AND public.fs_market_open();
GRANT SELECT ON public.affiliates_public TO anon,authenticated,service_role;

ALTER TABLE public.affiliate_leads
  ADD COLUMN IF NOT EXISTS authorisation_id uuid REFERENCES public.affiliate_authorisations(id),
  ADD COLUMN IF NOT EXISTS consent_version text,
  ADD COLUMN IF NOT EXISTS consented_at timestamptz;

-- Close the gap between form validation and INSERT. The trigger can read
-- the private release row and Auth records but cannot be called as an RPC.
CREATE OR REPLACE FUNCTION public.fs_guard_submission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  item uuid;
  partner public.affiliates;
  aircraft public.aircraft;
BEGIN
  IF NOT public.fs_is_privileged() THEN RAISE EXCEPTION 'submission_denied'; END IF;
  IF TG_TABLE_NAME='enquiries' THEN
    IF NEW.type='contact' AND NEW.aircraft_id IS NULL AND NEW.finance_status IS NULL THEN RETURN NEW; END IF;
    IF NEW.type IS DISTINCT FROM 'enquiry' OR NEW.aircraft_id IS NULL OR NEW.finance_status IS NOT NULL THEN
      RAISE EXCEPTION 'submission_denied';
    END IF;
  END IF;
  PERFORM FROM public.market_release WHERE singleton AND is_open FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;

  IF TG_TABLE_NAME='affiliate_leads' THEN
    IF NEW.consent_version IS DISTINCT FROM 'referral-v1' THEN RAISE EXCEPTION 'submission_denied'; END IF;
    SELECT a.* INTO partner FROM public.affiliates a
      JOIN public.affiliate_authorisations r ON r.affiliate_id=a.id
      WHERE a.id=NEW.affiliate_id AND a.status='active' AND r.id=NEW.authorisation_id
        AND r.revoked_at IS NULL AND r.approved_at<=clock_timestamp() AND r.expires_at>clock_timestamp()
      FOR SHARE OF a,r;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    PERFORM FROM public.profiles p JOIN auth.users u ON p.id=u.id
      WHERE p.id=NEW.user_id AND p.suspended_at IS NULL AND u.email_confirmed_at IS NOT NULL
        AND lower(u.email)=NEW.user_email FOR SHARE OF p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    NEW.consented_at := clock_timestamp();
    item := NEW.listing_id;
  ELSE
    item := NEW.aircraft_id;
  END IF;

  -- Allow safety reports on published sold pages, even after expiry.
  IF TG_TABLE_NAME='listing_reports' THEN
    PERFORM FROM public.aircraft WHERE id=item AND status IN ('active','sold') FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    RETURN NEW;
  END IF;
  IF item IS NOT NULL THEN
    SELECT a.* INTO aircraft FROM public.aircraft a
      JOIN public.profiles p ON p.id=a.user_id JOIN auth.users u ON u.id=p.id
      WHERE a.id=item AND a.status='active' AND a.expires_at>clock_timestamp()
        AND p.suspended_at IS NULL AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
      FOR SHARE OF a,p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
  END IF;
  IF TG_TABLE_NAME='affiliate_leads' THEN
    IF aircraft.user_id=NEW.user_id
      OR (partner.min_listing_price IS NOT NULL AND (aircraft.price>=partner.min_listing_price) IS NOT TRUE)
      OR (partner.max_listing_price IS NOT NULL AND (aircraft.price<=partner.max_listing_price) IS NOT TRUE)
      OR (cardinality(partner.categories)>0 AND (aircraft.category=ANY(partner.categories)) IS NOT TRUE)
      OR (cardinality(partner.states)>0 AND (aircraft.state=ANY(partner.states)) IS NOT TRUE)
    THEN RAISE EXCEPTION 'submission_denied'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_guard_submission() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_guard_submission ON public.enquiries;
CREATE TRIGGER fs_guard_submission BEFORE INSERT ON public.enquiries
  FOR EACH ROW EXECUTE FUNCTION public.fs_guard_submission();
DROP TRIGGER IF EXISTS fs_guard_submission ON public.listing_reports;
CREATE TRIGGER fs_guard_submission BEFORE INSERT ON public.listing_reports
  FOR EACH ROW EXECUTE FUNCTION public.fs_guard_submission();
DROP TRIGGER IF EXISTS fs_guard_submission ON public.affiliate_leads;
CREATE TRIGGER fs_guard_submission BEFORE INSERT ON public.affiliate_leads
  FOR EACH ROW EXECUTE FUNCTION public.fs_guard_submission();
COMMIT;

-- After launch control and buyer alerts. Operator only. No analytics endpoint,
-- CRM import, personal attributes, arbitrary labels or marketing permission.
BEGIN;
CREATE TABLE IF NOT EXISTS public.measurement_signups (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  intent text NOT NULL CHECK (intent IN ('buyer','private','business','unknown')),
  source text NOT NULL CHECK (source IN ('plane_sales','aus_flying','light_aircraft','aviation_trader',
    'aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral',
    'search','direct','unknown')),
  is_test boolean NOT NULL DEFAULT false
);
ALTER TABLE public.measurement_signups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.measurement_signups FROM PUBLIC,anon,authenticated,service_role;

-- This is untrusted self-description. Never use it for authorisation or
-- consent. A later login or user metadata edit must not rewrite a cohort.
CREATE OR REPLACE FUNCTION public.fs_measure_signup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  meta jsonb := NEW.raw_user_meta_data;
  kind text := 'unknown';
  channel text := 'unknown';
BEGIN
  IF meta->>'registration_intent'='seller' AND meta->>'account_type' IN ('private','business') THEN
    kind := meta->>'account_type';
    IF meta->>'launch_source_v1' IN ('plane_sales','aus_flying','light_aircraft','aviation_trader',
      'aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral','search','direct')
    THEN channel := meta->>'launch_source_v1'; END IF;
  ELSIF meta->>'registration_intent'='buyer' AND meta->>'account_type'='private' THEN
    kind := 'buyer';
  END IF;
  INSERT INTO public.measurement_signups(user_id,intent,source) VALUES(NEW.id,kind,channel);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- A reporting fault must not prevent account creation or log the payload.
  RAISE WARNING 'Signup measurement unavailable';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_measure_signup() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_measure_signup ON auth.users;
CREATE TRIGGER fs_measure_signup AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.fs_measure_signup();

-- Only the operator can designate an account for test use. Run before
-- fs_intake_event_trigger. Never rewrite an already submitted manifest.
CREATE OR REPLACE FUNCTION public.fs_flag_test_reservation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.stage<>'draft' THEN RETURN NEW; END IF;
  IF (TG_OP='UPDATE' AND OLD.is_test)
     OR EXISTS (SELECT FROM public.measurement_signups WHERE user_id=NEW.user_id AND is_test)
     OR EXISTS (SELECT FROM public.launch_reservations
                WHERE id=NEW.revision_of AND user_id=NEW.user_id AND is_test) THEN
    NEW.is_test := true;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_flag_test_reservation() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_flag_test_reservation ON public.launch_reservations;
CREATE TRIGGER fs_flag_test_reservation BEFORE INSERT OR UPDATE ON public.launch_reservations
  FOR EACH ROW EXECUTE FUNCTION public.fs_flag_test_reservation();

-- A single consistent read. Event dates cover the Brisbane calendar month.
-- All mutable measures are separately labelled at capture, never backdated.
CREATE OR REPLACE FUNCTION public.fs_measurement(month_start date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
  period_from timestamptz;
  period_to timestamptz;
  prior_from timestamptz;
  report jsonb;
BEGIN
  IF month_start IS NULL OR NOT isfinite(month_start) OR extract(day FROM month_start)<>1
      OR month_start > (now() AT TIME ZONE 'Australia/Brisbane')::date THEN
    RAISE EXCEPTION 'Use the first day of a current or past Brisbane month';
  END IF;
  period_from := month_start::timestamp AT TIME ZONE 'Australia/Brisbane';
  period_to := (month_start + interval '1 month') AT TIME ZONE 'Australia/Brisbane';
  prior_from := (month_start - interval '1 month') AT TIME ZONE 'Australia/Brisbane';

  WITH RECURSIVE accounts AS (
    SELECT p.id,p.created_at,coalesce(s.intent,'unknown') AS intent,coalesce(s.source,'unknown') AS source,
      u.email_confirmed_at<=now() AND u.email IS NOT NULL AND p.suspended_at IS NULL AND
      (CASE WHEN p.account_type='business' OR p.is_dealer OR p.pending_dealer OR p.dealer_id IS NOT NULL
              OR p.role='dealer' OR s.intent='business'
        THEN p.abn_verified_at<=now() AND nullif(trim(p.abn),'') IS NOT NULL AND lower(p.abn_status)='active'
        ELSE true END) AS verified
    FROM public.profiles p JOIN auth.users u ON u.id=p.id
    LEFT JOIN public.measurement_signups s ON s.user_id=p.id
    WHERE p.role IS DISTINCT FROM 'admin' AND s.is_test IS NOT TRUE
  ), registrations AS (
    SELECT *,intent IN ('private','business') AS seller FROM accounts
    WHERE created_at>=period_from AND created_at<period_to AND created_at<=now()
  ), alerts AS (
    SELECT r.source FROM public.buyer_alert_requests r JOIN public.buyer_alerts b USING(email_hash)
    WHERE NOT b.is_test AND r.confirmed_at>=period_from AND r.confirmed_at<period_to AND r.confirmed_at<=now()
  ), intake AS (
    SELECT r.id,r.user_id,r.revision_of,r.created_at,r.submitted_at,r.review_state,r.stage
    FROM public.launch_reservations r JOIN accounts a ON a.id=r.user_id WHERE NOT r.is_test
  ), releases AS (
    SELECT is_open FROM public.market_release WHERE singleton
  ), market AS (
    SELECT a.id,a.user_id,a.created_at,
      (SELECT is_open FROM releases) AND a.status='active' AND a.expires_at>now() AS active
    FROM public.aircraft a JOIN accounts p ON p.id=a.user_id
    WHERE NOT EXISTS (SELECT FROM public.launch_reservations r WHERE r.id=a.id AND r.is_test)
  ), lineage AS (
    -- Replacements are part of one intake. Publication keeps the same UUID.
    SELECT id,user_id,id AS root FROM intake WHERE revision_of IS NULL
    UNION ALL
    SELECT r.id,r.user_id,l.root FROM intake r JOIN lineage l ON l.id=r.revision_of AND l.user_id=r.user_id
  ), items AS (
    SELECT * FROM lineage
    UNION ALL
    SELECT id,user_id,id FROM market m WHERE NOT EXISTS (SELECT FROM public.launch_reservations r WHERE r.id=m.id)
  ), starts AS (
    SELECT (submitted_at>=created_at AND submitted_at<period_to AND submitted_at<=now()) IS TRUE AS completed
    FROM intake WHERE revision_of IS NULL AND created_at>=period_from AND created_at<period_to AND created_at<=now()
  ), reviews AS (
    SELECT item,occurred_at,event='approved' AS approved FROM public.launch_history
    WHERE event IN ('approved','rejected')
    UNION ALL
    SELECT target_id,created_at,action='listing.approve' FROM public.admin_audit
    WHERE target_type='aircraft' AND action IN ('listing.approve','listing.reject')
  ), decisions AS (
    SELECT i.root,i.user_id,min(r.occurred_at) AS first_review,
      min(r.occurred_at) FILTER (WHERE r.approved) AS first_approval,
      min(r.occurred_at) FILTER (WHERE NOT r.approved) AS first_rejection
    FROM items i JOIN reviews r ON r.item=i.id WHERE r.occurred_at<=now() GROUP BY i.root,i.user_id
  ), approvals AS (
    SELECT d.*,a.source,min(d.first_approval) OVER (PARTITION BY d.user_id) AS seller_first
    FROM decisions d JOIN accounts a ON a.id=d.user_id
  ), monthly_approvals AS (
    SELECT * FROM approvals WHERE first_approval>=period_from AND first_approval<period_to
  ), monthly_reviews AS (
    SELECT * FROM decisions WHERE first_review>=period_from AND first_review<period_to
  ), channels AS (
    SELECT source,count(*) FILTER (WHERE metric='signup') AS signups,
      count(*) FILTER (WHERE metric='approval') AS approvals,
      count(*) FILTER (WHERE metric='alert') AS alerts
    FROM (
      SELECT source,'signup' AS metric FROM registrations WHERE seller
      UNION ALL SELECT source,'approval' FROM monthly_approvals
      UNION ALL SELECT source,'alert' FROM alerts
    ) events GROUP BY source
  ), active_sellers AS (
    SELECT user_id FROM market WHERE active
    UNION SELECT user_id FROM intake WHERE stage='reserved' AND review_state='approved'
  ), prior_sellers AS (
    SELECT DISTINCT user_id FROM approvals WHERE first_approval>=prior_from AND first_approval<period_from
  ), inbox AS (
    SELECT m.active,e.status FROM public.enquiries e JOIN market m ON m.id=e.aircraft_id
    WHERE e.type='enquiry' AND e.status IS DISTINCT FROM 'spam'
      AND e.created_at>=period_from AND e.created_at<period_to AND e.created_at<=now()
  )
  SELECT jsonb_build_object(
    'classification','unverified_extract',
    'month_start',month_start,'timezone','Australia/Brisbane','month_closed',period_to<=now(),
    'captured_at',now(),
    'month',jsonb_build_object(
      'seller_registrations',(SELECT count(*) FROM registrations WHERE seller),
      'dealer_registrations',(SELECT count(*) FROM registrations WHERE intent='business'),
      'buyer_registrations',(SELECT count(*) FROM registrations WHERE intent='buyer'),
      'unknown_registrations',(SELECT count(*) FROM registrations WHERE intent='unknown'),
      'buyer_alert_confirmations',(SELECT count(*) FROM alerts),
      'intake_starts',(SELECT count(*) FROM starts),
      'starts_submitted',(SELECT count(*) FROM starts WHERE completed),
      'intake_completion_rate',(SELECT round(avg(completed::int),4) FROM starts),
      'marketplace_creations',(SELECT count(*) FROM market m WHERE m.created_at>=period_from
        AND m.created_at<period_to AND m.created_at<=now() AND NOT EXISTS (SELECT FROM intake i WHERE i.id=m.id)),
      'first_approvals',(SELECT count(*) FROM monthly_approvals),
      'first_approved_sellers',(SELECT count(DISTINCT user_id) FROM monthly_approvals WHERE seller_first>=period_from),
      'first_reviews',(SELECT count(*) FROM monthly_reviews),
      'first_review_passes',(SELECT count(*) FROM monthly_reviews
        WHERE first_approval=first_review AND first_rejection IS DISTINCT FROM first_review)
    ),
    'by_source',coalesce((SELECT jsonb_object_agg(source,jsonb_build_object(
      'seller_registrations',signups,'first_approvals',approvals,'buyer_alert_confirmations',alerts)) FROM channels),'{}'),
    'at_capture',jsonb_build_object(
      'market_open',(SELECT is_open FROM releases),
      'verified_month_sellers',(SELECT count(*) FROM registrations WHERE seller AND verified),
      'private_approved',(SELECT count(*) FROM intake WHERE stage='reserved' AND review_state='approved'),
      'active_public',(SELECT count(*) FROM market WHERE active),
      'eligible_aircraft',progress.qualifying_aircraft,'eligible_sellers',progress.qualifying_sellers,
      'remaining_to_100',greatest(100-progress.qualifying_aircraft,0),
      'pipeline',progress.in_pipeline,'conflicts',progress.conflicts,
      'awaiting_review',progress.awaiting_review,'awaiting_confirmation',progress.awaiting_confirmation,
      'prior_month_approved_sellers',(SELECT count(*) FROM prior_sellers),
      'of_those_active',(SELECT count(*) FROM prior_sellers JOIN active_sellers USING(user_id)),
      'month_nonspam_inbox',(SELECT count(*) FROM inbox),
      'of_those_marked_qualified',(SELECT count(*) FROM inbox WHERE status='qualified'),
      'month_inbox_on_active_public',(SELECT count(*) FROM inbox WHERE active),
      'month_inbox_per_active_public',round((SELECT count(*) FROM inbox WHERE active)::numeric /
        nullif((SELECT count(*) FROM market WHERE active),0),4)
    )
  ) INTO report FROM public.fs_intake_progress progress;
  RETURN report;
END $$;
REVOKE ALL ON FUNCTION public.fs_measurement(date) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;

-- Requires launch control and buyer alerts. No backfill or network calls.
BEGIN;

-- Only a database operator may record evidence from an approved opt-in or
-- reconcile a withdrawal. Changing the account mailbox invalidates consent.
CREATE TABLE IF NOT EXISTS public.email_permissions (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  programme text NOT NULL CHECK (programme IN ('onboarding','saved_search')),
  email_hash text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  consent_version text NOT NULL CHECK (consent_version=programme||'-v1'),
  evidence_ref text NOT NULL CHECK (length(btrim(evidence_ref)) BETWEEN 8 AND 120),
  consented_at timestamptz NOT NULL,
  withdrawn_at timestamptz CHECK (withdrawn_at >= consented_at),
  PRIMARY KEY (user_id,programme,consented_at)
);
CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email_hash text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  scope text NOT NULL CHECK (scope IN ('all','promotions','onboarding','saved_search')),
  reason text NOT NULL CHECK (reason IN ('unsubscribe','manual','bounce','complaint')),
  suppressed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(email_hash,scope)
);
ALTER TABLE public.email_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_permissions,public.email_suppressions FROM PUBLIC,anon,authenticated,service_role;

-- Apply mailbox-level holds to direct notifications as well as cron jobs.
-- Buyer-only withdrawal remains independent of transactional seller notices.
CREATE OR REPLACE FUNCTION public.fs_mailbox_allowed(address text, programme text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH recipient AS (
    SELECT encode(sha256(convert_to(lower(btrim(address)),'UTF8')),'hex') AS fingerprint
  )
  SELECT address IS NOT NULL AND programme IN ('transactional','launch','listing','onboarding','saved_search')
    AND NOT EXISTS (SELECT FROM public.email_suppressions s WHERE s.email_hash=r.fingerprint
      AND (s.scope='all' OR (programme IN ('onboarding','saved_search') AND s.scope IN ('promotions',programme))))
    AND NOT EXISTS (SELECT FROM public.buyer_alerts b WHERE b.email_hash=r.fingerprint
      AND b.suppression_reason IN ('bounce','complaint'))
  FROM recipient r
$$;
REVOKE ALL ON FUNCTION public.fs_mailbox_allowed(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_mailbox_allowed(text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.fs_delivery_recipient(owner_id uuid, programme text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH recipient AS (
    SELECT u.email,encode(sha256(convert_to(lower(btrim(u.email)),'UTF8')),'hex') AS fingerprint
    FROM auth.users u JOIN public.profiles p ON p.id=u.id
    WHERE u.id=owner_id AND u.email_confirmed_at IS NOT NULL AND p.suspended_at IS NULL
      AND u.email ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$'
      AND length(u.email)<=254 AND programme IN ('launch','listing','onboarding','saved_search')
      AND EXISTS (SELECT FROM public.market_release WHERE singleton AND
        (is_open OR (programme='launch' AND first_opened_at IS NULL)))
  )
  SELECT r.email FROM recipient r
  WHERE public.fs_mailbox_allowed(r.email,programme)
    AND (programme IN ('launch','listing') OR (
      SELECT c.email_hash=r.fingerprint AND c.withdrawn_at IS NULL
      FROM public.email_permissions c WHERE c.user_id=owner_id AND c.programme=$2 AND c.consented_at<=now()
      ORDER BY c.consented_at DESC LIMIT 1
    ))
$$;
REVOKE ALL ON FUNCTION public.fs_delivery_recipient(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_delivery_recipient(uuid,text) TO service_role;

-- Check eligibility before the limit to avoid starving opted-in recipients.
-- A no-match check advances the scan, never the last successful send.
ALTER TABLE public.saved_searches ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;
CREATE OR REPLACE FUNCTION public.fs_optional_email_batch(programme text)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH onboarding AS (
    SELECT p.id,p.onboarding_step_sent,
      CASE WHEN p.created_at>now()-interval '7 days' THEN 'day2' ELSE 'day7' END AS step
    FROM public.fs_onboarding p
    WHERE programme='onboarding' AND p.created_at<=now()-interval '2 days'
      AND p.created_at>now()-interval '14 days'
      AND NOT EXISTS (SELECT FROM public.launch_reservations r WHERE r.user_id=p.id AND r.stage<>'draft')
  ), candidates AS (
    SELECT id,jsonb_build_object('id',id,'user_id',id,'step',step) AS payload
    FROM onboarding WHERE onboarding_step_sent IS DISTINCT FROM step
      AND onboarding_step_sent IS DISTINCT FROM 'day7'
      AND public.fs_delivery_recipient(id,programme) IS NOT NULL
    UNION ALL
    SELECT s.id,jsonb_build_object('id',s.id,'user_id',s.user_id,'name',s.name,
      'filters',s.filters,'frequency',s.frequency,'last_sent_at',s.last_sent_at)
    FROM public.saved_searches s WHERE programme='saved_search'
      AND (s.frequency='daily' OR (s.frequency='weekly' AND extract(isodow FROM now() AT TIME ZONE 'UTC')=1))
      AND (s.last_sent_at IS NULL OR s.last_sent_at<date_trunc('day',now(),'UTC'))
      AND (s.last_checked_at IS NULL OR s.last_checked_at<date_trunc('day',now(),'UTC'))
      AND public.fs_delivery_recipient(s.user_id,programme) IS NOT NULL
  )
  SELECT payload FROM candidates ORDER BY id LIMIT 32
$$;
REVOKE ALL ON FUNCTION public.fs_optional_email_batch(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_optional_email_batch(text) TO service_role;

-- Filter suppressed owners before bounding the reminder batch. Include old
-- expiry notices too, so the worker can discard superseded events.
CREATE OR REPLACE FUNCTION public.fs_listing_email_batch()
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH reminders AS (
    SELECT a.id,a.user_id,a.title,a.expires_at FROM public.aircraft a
    WHERE a.status='active' AND a.expires_at>now() AND a.expires_at<=now()+interval '7 days'
      AND a.renewal_reminder_sent_at IS NULL AND public.fs_delivery_recipient(a.user_id,'listing') IS NOT NULL
    ORDER BY a.expires_at,a.id LIMIT 16
  ), notices AS (
    SELECT n.id,n.expired_at,a.user_id,a.title,a.status,a.expires_at FROM public.expiry_notices n
      JOIN public.aircraft a ON a.id=n.aircraft_id
    WHERE public.fs_market_open()
    ORDER BY n.expired_at,n.id LIMIT 16
  )
  SELECT to_jsonb(r) FROM reminders r UNION ALL SELECT to_jsonb(n) FROM notices n
$$;
REVOKE ALL ON FUNCTION public.fs_listing_email_batch() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_listing_email_batch() TO service_role;

-- Transactional outbox. No payload, review notes or clear-text addresses.
CREATE TABLE IF NOT EXISTS public.launch_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item uuid NOT NULL REFERENCES public.launch_reservations(id) ON DELETE CASCADE,
  history_id bigint UNIQUE REFERENCES public.launch_history(id),
  event text NOT NULL CHECK (event IN ('submitted','approved','rejected','reconfirm','transferred')),
  email_hash text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  lease uuid,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','accepted','skipped','held')),
  provider_id text UNIQUE CHECK (provider_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  finished_at timestamptz,
  CHECK ((event='transferred')=(history_id IS NULL)),
  CHECK ((state='leased')=(lease IS NOT NULL)),
  CHECK ((state='accepted')=(provider_id IS NOT NULL)),
  CHECK ((state IN ('accepted','skipped','held'))=(finished_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS fs_one_launch_publication ON public.launch_delivery(item) WHERE event='transferred';
CREATE INDEX IF NOT EXISTS fs_due_launch_mail ON public.launch_delivery(due_at,id) WHERE state IN ('pending','leased');
CREATE INDEX IF NOT EXISTS fs_launch_history_by_item ON public.launch_history(item,id DESC);
ALTER TABLE public.launch_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_delivery FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fs_queue_launch_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; reservation uuid; source_id bigint;
BEGIN
  IF TG_TABLE_NAME='launch_history' THEN
    kind:=NEW.event; reservation:=NEW.item; source_id:=NEW.id;
  ELSE
    -- A legacy transfer to pending moderation is not a publication.
    IF NOT EXISTS (SELECT FROM public.aircraft a WHERE a.id=NEW.id AND a.user_id=NEW.user_id
      AND a.status='active') THEN RETURN NEW; END IF;
    kind:='transferred'; reservation:=NEW.id;
  END IF;
  INSERT INTO public.launch_delivery(item,history_id,event,email_hash)
    SELECT r.id,source_id,kind,encode(sha256(convert_to(lower(btrim(u.email)),'UTF8')),'hex')
    FROM public.launch_reservations r JOIN auth.users u ON u.id=r.user_id
    WHERE r.id=reservation AND NOT r.is_test AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
    ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_queue_launch_delivery() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS fs_launch_history_mail ON public.launch_history;
CREATE TRIGGER fs_launch_history_mail AFTER INSERT ON public.launch_history
  FOR EACH ROW WHEN (NEW.event IN ('submitted','approved','rejected','reconfirm'))
  EXECUTE FUNCTION public.fs_queue_launch_delivery();
DROP TRIGGER IF EXISTS fs_launch_publication_mail ON public.launch_reservations;
CREATE TRIGGER fs_launch_publication_mail AFTER UPDATE OF stage ON public.launch_reservations
  FOR EACH ROW WHEN (NEW.stage='transferred' AND OLD.stage='reserved')
  EXECUTE FUNCTION public.fs_queue_launch_delivery();

-- An operator initiates a bounded revalidation wave when the actual launch
-- window is known. No periodic reminders while the marketplace is waiting.
CREATE OR REPLACE FUNCTION public.fs_request_reconfirmation(actor uuid, decision_ref text)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE n integer;
BEGIN
  IF coalesce(length(btrim(decision_ref)),0) NOT BETWEEN 8 AND 120
    OR NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL)
    THEN RAISE EXCEPTION 'decision_required'; END IF;
  LOCK TABLE public.launch_reservations IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT FROM public.market_release WHERE singleton AND NOT is_open AND first_opened_at IS NULL)
    THEN RAISE EXCEPTION 'intake_closed'; END IF;
  INSERT INTO public.launch_history(item,actor,event)
    SELECT q.id,actor,'reconfirm' FROM public.fs_intake_quality q
    WHERE q.outcome='reconfirm' AND public.fs_delivery_recipient(q.user_id,'launch') IS NOT NULL
      AND NOT EXISTS (SELECT FROM public.launch_history h WHERE h.item=q.id
        AND h.event='reconfirm' AND h.occurred_at>=now()-interval '48 hours')
    ORDER BY q.id LIMIT 250;
  GET DIAGNOSTICS n=ROW_COUNT;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,after)
    VALUES(actor,'launch.reconfirm','market_release',actor,
      jsonb_build_object('decision',btrim(decision_ref),'queued',n));
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.fs_request_reconfirmation(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Claim one message immediately before dispatch. A concurrent worker can
-- never claim the same lease. Stale work is consumed within the same cap.
CREATE OR REPLACE FUNCTION public.fs_claim_launch_delivery()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.launch_delivery; destination text;
BEGIN
  IF NOT EXISTS (SELECT FROM public.market_release WHERE singleton AND (is_open OR first_opened_at IS NULL))
    THEN RETURN NULL; END IF;
  SELECT * INTO job FROM public.launch_delivery
    WHERE state IN ('pending','leased') AND due_at<=now()
    ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Resolve uncertain outcomes manually before the provider deduplication
  -- window expires. Never replay a stale backlog after enabling delivery.
  IF job.attempts>=4 OR job.first_attempt_at<=now()-interval '20 hours'
    OR job.created_at<=now()-interval '48 hours' THEN
    UPDATE public.launch_delivery SET state='held',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','held');
  END IF;
  SELECT public.fs_delivery_recipient(r.user_id,'launch') INTO destination
  FROM public.launch_reservations r
  WHERE r.id=job.item AND NOT r.is_test AND r.free_listing
    AND NOT EXISTS (SELECT FROM public.launch_history h WHERE h.item=r.id AND h.id>job.history_id
      AND h.event IN ('submitted','approved','rejected','reconfirm'))
    AND CASE job.event
      WHEN 'transferred' THEN r.stage='transferred' AND r.review_state='approved' AND r.authentic
        AND public.fs_market_open() AND EXISTS (SELECT FROM public.aircraft a
          WHERE a.id=r.id AND a.user_id=r.user_id AND a.status='active' AND a.expires_at>now())
      WHEN 'submitted' THEN r.stage='reserved' AND r.review_state='pending'
      WHEN 'rejected' THEN r.stage='reserved' AND r.review_state='rejected'
      ELSE r.stage='reserved' AND r.review_state='approved' AND r.authentic
        AND r.reviewed_at BETWEEN now()-interval '30 days' AND now()
        AND EXISTS (SELECT FROM public.profiles p WHERE p.id=r.reviewed_by AND p.role='admin'
          AND p.id<>r.user_id AND p.suspended_at IS NULL)
        AND (job.event='approved' OR (NOT public.fs_market_open()
          AND (r.confirmed_at IS NULL OR r.confirmed_at<now()-interval '48 hours')))
    END;
  IF destination IS NULL OR encode(sha256(convert_to(lower(btrim(destination)),'UTF8')),'hex')<>job.email_hash THEN
    UPDATE public.launch_delivery SET state='skipped',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','skipped');
  END IF;
  UPDATE public.launch_delivery SET lease=gen_random_uuid(),state='leased',attempts=attempts+1,
    first_attempt_at=coalesce(first_attempt_at,now()),due_at=now()+interval '5 minutes'
    WHERE id=job.id RETURNING * INTO job;
  RETURN jsonb_build_object('state','leased','id',job.id,'lease',job.lease,'item',job.item,
    'event',job.event,'recipient',destination);
END $$;

CREATE OR REPLACE FUNCTION public.fs_finish_launch_delivery(job_id uuid, lease_id uuid, receipt text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.launch_delivery
  SET lease=NULL,provider_id=receipt,
    state=CASE WHEN receipt IS NOT NULL THEN 'accepted' WHEN attempts>=4 THEN 'held' ELSE 'pending' END,
    finished_at=CASE WHEN receipt IS NOT NULL OR attempts>=4 THEN now() END,
    due_at=now()+CASE attempts WHEN 1 THEN interval '5 minutes' WHEN 2 THEN interval '20 minutes' ELSE interval '80 minutes' END
  WHERE id=job_id AND state='leased' AND lease=lease_id;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.fs_claim_launch_delivery(),public.fs_finish_launch_delivery(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_claim_launch_delivery(),public.fs_finish_launch_delivery(uuid,uuid,text)
  TO service_role;
COMMIT;

-- One opening announcement per confirmed buyer. No API role can approve a
-- recipient list, change the copy version, inspect the ledger or reset a send.
BEGIN;
CREATE TABLE IF NOT EXISTS public.buyer_opening_approvals (
  reference text PRIMARY KEY CHECK (length(btrim(reference)) BETWEEN 8 AND 120),
  release_ref text NOT NULL REFERENCES public.release_decisions(reference),
  authorised_by uuid NOT NULL REFERENCES public.profiles(id),
  approved_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  copy_version text NOT NULL CHECK (copy_version='buyer-opening-v1'),
  audience_snapshot text NOT NULL CHECK (audience_snapshot ~ '^[0-9a-f]{64}$'),
  recipients integer NOT NULL CHECK (recipients>0)
);
CREATE TABLE IF NOT EXISTS public.buyer_opening_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_hash text UNIQUE NOT NULL REFERENCES public.buyer_alerts(email_hash),
  confirm_hash text NOT NULL REFERENCES public.buyer_alert_requests(confirm_hash),
  approval_ref text NOT NULL REFERENCES public.buyer_opening_approvals(reference),
  unsubscribe_hash text UNIQUE CHECK (unsubscribe_hash ~ '^[0-9a-f]{64}$'),
  message_hash text CHECK (message_hash ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','accepted','skipped','held')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  first_attempt_at timestamptz,
  due_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  prepared_at timestamptz,
  provider_id text UNIQUE CHECK (provider_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  finished_at timestamptz,
  CHECK ((state='leased')=(lease IS NOT NULL)),
  CHECK ((state='accepted')=(provider_id IS NOT NULL)),
  CHECK ((state IN ('accepted','skipped','held'))=(finished_at IS NOT NULL)),
  CHECK ((unsubscribe_hash IS NULL)=(message_hash IS NULL))
);
CREATE INDEX IF NOT EXISTS fs_due_buyer_opening ON public.buyer_opening_delivery(due_at,id)
  WHERE state IN ('pending','leased');
ALTER TABLE public.buyer_opening_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_opening_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.buyer_opening_approvals,public.buyer_opening_delivery
  FROM PUBLIC,anon,authenticated,service_role;

-- Scoped seller opt-outs have no effect on a separately requested buyer alert.
CREATE OR REPLACE VIEW public.fs_opening_eligible WITH (security_barrier=true) AS
SELECT b.email_hash,r.confirm_hash FROM public.buyer_alerts b
JOIN public.buyer_alert_requests r USING(email_hash)
JOIN public.market_release m ON m.singleton AND m.is_open
WHERE b.suppressed_at IS NULL AND NOT b.is_test AND b.email IS NOT NULL
  AND r.consent_version='buyer-launch-v1' AND r.confirmed_at<=m.first_opened_at
  AND NOT EXISTS (SELECT FROM public.email_suppressions s WHERE s.email_hash=b.email_hash
    AND s.scope IN ('all','promotions'));
CREATE OR REPLACE VIEW public.fs_opening_audience WITH (security_barrier=true) AS
SELECT count(*) AS recipients,
  encode(sha256(convert_to(string_agg(e.email_hash||e.confirm_hash,',' ORDER BY e.email_hash),'UTF8')),'hex') AS snapshot
FROM public.fs_opening_eligible e LEFT JOIN public.buyer_opening_delivery d USING(email_hash)
WHERE d.id IS NULL OR d.state='pending' OR (d.state='leased' AND d.due_at<=now());

-- A relock invalidates the authorisation even if the same code later reopens.
CREATE OR REPLACE VIEW public.fs_opening_active WITH (security_barrier=true) AS
SELECT a.reference,r.candidate FROM public.buyer_opening_approvals a
JOIN public.market_release m ON m.singleton AND m.is_open
JOIN public.release_decisions r ON r.reference=a.release_ref AND r.used_at=m.changed_at
JOIN public.profiles p ON p.id=a.authorised_by AND p.role='admin' AND p.suspended_at IS NULL
WHERE a.revoked_at IS NULL AND a.approved_at BETWEEN now()-interval '24 hours' AND now()
  AND a.copy_version='buyer-opening-v1';
REVOKE ALL ON public.fs_opening_eligible,public.fs_opening_audience,public.fs_opening_active
  FROM PUBLIC,anon,authenticated,service_role;

-- The operator verifies the separate owner decision, delivery limits, copy
-- version and aggregate audience outside the API, after public launch checks.
CREATE OR REPLACE FUNCTION public.fs_approve_buyer_opening(actor uuid,decision text,release_ref text,
    expected_snapshot text,copy_version text)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE audience record;
BEGIN
  IF decision IS NULL OR btrim(decision)=release_ref OR copy_version IS DISTINCT FROM 'buyer-opening-v1'
    OR NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL)
    THEN RAISE EXCEPTION 'buyer_decision_required'; END IF;
  PERFORM FROM public.market_release m JOIN public.release_decisions r ON r.used_at=m.changed_at
    WHERE m.singleton AND m.is_open AND r.reference=release_ref FOR SHARE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'buyer_market_closed'; END IF;
  LOCK TABLE public.buyer_alerts,public.email_suppressions,public.buyer_opening_delivery IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT FROM public.buyer_opening_delivery WHERE state='leased' AND due_at>now())
    THEN RAISE EXCEPTION 'in_flight'; END IF;
  UPDATE public.buyer_opening_delivery SET state='pending',lease=NULL WHERE state='leased' AND due_at<=now();
  SELECT * INTO audience FROM public.fs_opening_audience;
  IF audience.recipients=0 OR expected_snapshot IS DISTINCT FROM audience.snapshot THEN
    RAISE EXCEPTION 'buyer_audience_changed';
  END IF;
  UPDATE public.buyer_opening_approvals SET revoked_at=now() WHERE revoked_at IS NULL;
  INSERT INTO public.buyer_opening_approvals(reference,release_ref,authorised_by,copy_version,audience_snapshot,recipients)
    VALUES(btrim(decision),release_ref,actor,copy_version,expected_snapshot,audience.recipients);
  INSERT INTO public.buyer_opening_delivery(email_hash,confirm_hash,approval_ref)
    SELECT email_hash,confirm_hash,btrim(decision) FROM public.fs_opening_eligible
    ON CONFLICT (email_hash) DO UPDATE SET approval_ref=excluded.approval_ref
      WHERE buyer_opening_delivery.state='pending';
  RETURN audience.recipients;
END $$;
REVOKE ALL ON FUNCTION public.fs_approve_buyer_opening(uuid,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

-- Return opaque identifiers only. The mailbox is resolved immediately before
-- the single network attempt, after the signed withdrawal link is prepared.
CREATE OR REPLACE FUNCTION public.fs_claim_buyer_opening(build_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.buyer_opening_delivery;
BEGIN
  IF NOT EXISTS (SELECT FROM public.fs_opening_active WHERE candidate=build_sha) THEN
    RETURN jsonb_build_object('state','blocked');
  END IF;
  SELECT d.* INTO job FROM public.buyer_opening_delivery d JOIN public.fs_opening_active a
    ON a.reference=d.approval_ref AND a.candidate=build_sha
    WHERE d.state IN ('pending','leased') AND d.due_at<=now()
    ORDER BY d.due_at,d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF job.attempts>=3 OR job.first_attempt_at<=now()-interval '20 hours' THEN
    UPDATE public.buyer_opening_delivery SET state='held',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','held');
  END IF;
  UPDATE public.buyer_opening_delivery SET state='leased',lease=gen_random_uuid(),prepared_at=NULL,
    due_at=now()+interval '5 minutes',attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,now())
    WHERE id=job.id RETURNING * INTO job;
  RETURN jsonb_build_object('state','leased','id',job.id,'lease',job.lease);
END $$;

CREATE OR REPLACE FUNCTION public.fs_prepare_buyer_opening(job_id uuid,lease_id uuid,build_sha text,
    withdrawal text,payload_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.buyer_opening_delivery; destination text;
BEGIN
  SELECT * INTO job FROM public.buyer_opening_delivery WHERE id=job_id AND state='leased'
    AND lease=lease_id AND prepared_at IS NULL AND due_at>now() FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.fs_opening_active
      WHERE reference=job.approval_ref AND candidate=build_sha) THEN
    RETURN jsonb_build_object('state','blocked');
  END IF;
  IF withdrawal IS NULL OR payload_hash IS NULL OR (job.message_hash IS NOT NULL AND
    (job.message_hash<>payload_hash OR job.unsubscribe_hash<>withdrawal)) THEN
    UPDATE public.buyer_opening_delivery SET state='held',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','held');
  END IF;
  SELECT b.email INTO destination FROM public.buyer_alerts b JOIN public.fs_opening_eligible e USING(email_hash)
    WHERE b.email_hash=job.email_hash AND e.confirm_hash=job.confirm_hash
      AND b.suppressed_at IS NULL AND NOT b.is_test FOR SHARE OF b;
  IF destination IS NULL THEN
    UPDATE public.buyer_opening_delivery SET state='skipped',lease=NULL,finished_at=now() WHERE id=job.id;
    RETURN jsonb_build_object('state','skipped');
  END IF;
  UPDATE public.buyer_opening_delivery SET prepared_at=now(),unsubscribe_hash=withdrawal,message_hash=payload_hash
    WHERE id=job.id;
  RETURN jsonb_build_object('state','ready','recipient',destination);
END $$;

CREATE OR REPLACE FUNCTION public.fs_finish_buyer_opening(job_id uuid,lease_id uuid,receipt text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.buyer_opening_delivery SET provider_id=receipt,lease=NULL,
    state=CASE WHEN receipt IS NOT NULL THEN 'accepted' WHEN attempts>=3 THEN 'held' ELSE 'pending' END,
    finished_at=CASE WHEN receipt IS NOT NULL OR attempts>=3 THEN now() END,
    due_at=now()+interval '5 minutes'
    WHERE id=job_id AND state='leased' AND lease=lease_id AND prepared_at IS NOT NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.fs_claim_buyer_opening(text),
  public.fs_prepare_buyer_opening(uuid,uuid,text,text,text),public.fs_finish_buyer_opening(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_claim_buyer_opening(text),
  public.fs_prepare_buyer_opening(uuid,uuid,text,text,text),public.fs_finish_buyer_opening(uuid,uuid,text)
  TO service_role;

-- Both the original signup link and the opening message keep working after
-- the sending flag, campaign approval or signing key is retired.
CREATE OR REPLACE FUNCTION public.fs_buyer_unsubscribe(proof text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE fingerprint text;
BEGIN
  SELECT email_hash INTO fingerprint FROM public.buyer_alert_requests WHERE unsubscribe_hash=proof;
  IF NOT FOUND THEN
    SELECT email_hash INTO fingerprint FROM public.buyer_opening_delivery WHERE unsubscribe_hash=proof;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  UPDATE public.buyer_alerts SET email=NULL,suppressed_at=now(),suppression_reason='unsubscribe'
    WHERE email_hash=fingerprint AND suppressed_at IS NULL;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.fs_buyer_unsubscribe(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_buyer_unsubscribe(text) TO service_role;
COMMIT;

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

-- Launch staff can review a linked business application without opening the
-- full administration console. Never expose the directory before opening.
BEGIN;
DROP POLICY IF EXISTS fs_dealer_release ON public.dealers;
CREATE POLICY fs_dealer_release ON public.dealers AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING ((SELECT public.fs_market_open()) OR (SELECT public.fs_is_admin()));

-- Include only facts needed to assess the submitting business. The intake
-- queue still requires a separate audited action to obtain a seller email.
CREATE OR REPLACE VIEW public.fs_intake_business WITH (security_barrier=true) AS
SELECT r.id, p.abn_business_name AS name, p.abn_state AS region,
       CASE WHEN p.dealer_id IS NOT NULL AND d.verified THEN 'approved'
            WHEN p.abn_verified_at IS NULL OR lower(coalesce(p.abn_status,'')) <> 'active'
              OR p.suspended_at IS NOT NULL OR p.dealer_id IS NOT NULL THEN 'check'
            ELSE coalesce(app.status,'unlinked') END AS status,
       CASE WHEN app.status='pending' AND p.dealer_id IS NULL THEN app.id END AS application,
       CASE WHEN app.status='pending' AND p.dealer_id IS NULL THEN p.abn END AS abn
FROM public.launch_reservations r
JOIN public.profiles p ON p.id=r.user_id
LEFT JOIN public.dealers d ON p.dealer_id=d.id
LEFT JOIN LATERAL (
  SELECT a.id,a.status FROM public.dealer_applications a
  WHERE a.user_id=p.id AND a.abn=p.abn AND a.status IN ('pending','rejected')
  ORDER BY (a.status='pending') DESC,a.created_at DESC,a.id LIMIT 1
) app ON true
WHERE NOT r.is_test AND r.stage='reserved' AND r.review_state IN ('approved','pending')
  AND p.account_type='business';
REVOKE ALL ON public.fs_intake_business FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.fs_intake_business TO service_role;

-- The general dealer review path also rechecks current ABN status under lock.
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
    IF lower(coalesce(applicant.abn_status,'')) <> 'active' OR applicant.abn_verified_at IS NULL OR applicant.abn IS NULL OR applicant.abn IS DISTINCT FROM app.abn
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

-- A business decision never approves an aircraft. The existing review
-- function writes the directory, profile link, notification and audit together.
CREATE OR REPLACE FUNCTION public.fs_intake_review_business(
  actor uuid, reservation uuid, application uuid, decision text, attest boolean, note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE seller uuid; result jsonb;
BEGIN
  IF decision IS NULL OR decision NOT IN ('approved','rejected')
     OR (decision='approved' AND attest IS DISTINCT FROM true)
     OR (decision='rejected' AND length(btrim(coalesce(note,''))) NOT BETWEEN 5 AND 500)
     THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  SELECT user_id INTO STRICT seller FROM public.launch_reservations
    WHERE id=reservation AND NOT is_test AND stage='reserved'
      AND review_state IN ('approved','pending') FOR UPDATE;
  PERFORM public.fs_launch_check_seller(seller);
  IF NOT EXISTS(SELECT FROM public.fs_intake_business b WHERE b.id=reservation
       AND b.application=$3 AND b.status='pending')
    OR NOT EXISTS(SELECT FROM public.dealer_applications a WHERE a.id=application AND a.user_id=seller)
    THEN RAISE EXCEPTION 'application_changed'; END IF;
  result := public.fs_review_dealer(actor,application,decision='approved',btrim(note));
  IF (result->>'user_id')::uuid IS DISTINCT FROM seller THEN RAISE EXCEPTION 'application_changed'; END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.fs_intake_review_business(uuid,uuid,uuid,text,boolean,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_intake_review_business(uuid,uuid,uuid,text,boolean,text) TO service_role;

-- An ABN-checked business awaiting a public badge is not a private owner.
-- A row counts towards every facet if all filters match. If it misses
-- exactly one dimension, count it only for that dimension's alternatives.
CREATE OR REPLACE FUNCTION public.aircraft_facet_counts(filters jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH matched AS MATERIALIZED (
  SELECT a.category,a.manufacturer,a.model,a.state,a.country,a.condition,a.engine_count,a.engine_type,a.engine_make,a.avionics_suite,a.autopilot,a.damage_history,
    array_remove(ARRAY[
      CASE WHEN filters ? 'categories' AND NOT coalesce((filters->'categories') ? a.category::text,false) THEN 'categoryCounts' END,
      CASE WHEN filters ? 'manufacturers' AND NOT coalesce((filters->'manufacturers') ? a.manufacturer::text,false) THEN 'makeCounts' END,
      CASE WHEN filters ? 'models' AND NOT coalesce((filters->'models') ? a.model::text,false) THEN 'modelCounts' END,
      CASE WHEN filters ? 'states' AND NOT coalesce((filters->'states') ? a.state::text,false) THEN 'stateCounts' END,
      CASE WHEN filters ? 'countries' AND NOT coalesce((filters->'countries') ? a.country::text,false) THEN 'countryCounts' END,
      CASE WHEN filters ? 'conditions' AND NOT coalesce((filters->'conditions') ? a.condition::text,false) THEN 'conditionCounts' END,
      CASE WHEN filters ? 'engineCounts' AND NOT coalesce((filters->'engineCounts') ? a.engine_count::text,false) THEN 'engineCountCounts' END,
      CASE WHEN filters ? 'engineTypes' AND NOT coalesce((filters->'engineTypes') ? a.engine_type::text,false) THEN 'engineTypeCounts' END,
      CASE WHEN filters ? 'engineMakes' AND NOT coalesce((filters->'engineMakes') ? a.engine_make::text,false) THEN 'engineMakeCounts' END,
      CASE WHEN filters ? 'avionicsSuites' AND NOT coalesce((filters->'avionicsSuites') ? a.avionics_suite::text,false) THEN 'avSuiteCounts' END,
      CASE WHEN filters ? 'autopilots' AND NOT coalesce((filters->'autopilots') ? a.autopilot::text,false) THEN 'autopilotCounts' END,
      CASE WHEN filters ? 'damageHistory' AND NOT coalesce((filters->'damageHistory') ? a.damage_history::text,false) THEN 'damageCounts' END
    ],NULL) misses
  FROM public.aircraft a WHERE a.status='active'
    AND (NOT filters ? 'minPrice' OR a.price >= (filters->>'minPrice')::numeric)
    AND (NOT filters ? 'maxPrice' OR a.price <= (filters->>'maxPrice')::numeric)
    AND (NOT filters ? 'yearFrom' OR a.year >= (filters->>'yearFrom')::numeric)
    AND (NOT filters ? 'yearTo' OR a.year <= (filters->>'yearTo')::numeric)
    AND (NOT filters ? 'maxHours' OR a.ttaf <= (filters->>'maxHours')::numeric)
    AND (NOT filters ? 'cruiseMin' OR a.cruise_kts >= (filters->>'cruiseMin')::numeric)
    AND (NOT filters ? 'rangeMin' OR a.range_nm >= (filters->>'rangeMin')::numeric)
    AND (NOT filters ? 'usefulLoadMin' OR a.useful_load >= (filters->>'usefulLoadMin')::numeric)
    AND (NOT filters ? 'fuelBurnMax' OR a.fuel_burn <= (filters->>'fuelBurnMax')::numeric)
    AND (NOT filters ? 'mtowMin' OR a.mtow >= (filters->>'mtowMin')::numeric)
    AND (NOT filters ? 'mtowMax' OR a.mtow <= (filters->>'mtowMax')::numeric)
    AND (NOT filters ? 'ceilingMin' OR a.service_ceiling >= (filters->>'ceilingMin')::numeric)
    AND (NOT filters ? 'smohMax' OR a.eng_hours <= (filters->>'smohMax')::numeric)
    AND (NOT filters ? 'ownerMaxCount' OR a.owner_count <= (filters->>'ownerMaxCount')::numeric)
    AND (NOT filters ? 'ifrOnly' OR a.ifr)
    AND (NOT filters ? 'glassOnly' OR a.glass_cockpit)
    AND (NOT filters ? 'retractable' OR a.retractable)
    AND (NOT filters ? 'pressurised' OR a.pressurised)
    AND (NOT filters ? 'adsbIn' OR a.adsb_in)
    AND (NOT filters ? 'adsbOut' OR a.adsb_out)
    AND (NOT filters ? 'synVis' OR a.syn_vis)
    AND (NOT filters ? 'deIce' OR a.de_ice)
    AND (NOT filters ? 'airCon' OR a.air_con)
    AND (NOT filters ? 'cargoDoor' OR a.cargo_door)
    AND (NOT filters ? 'parachute' OR a.parachute)
    AND (NOT filters ? 'logbooksComplete' OR a.logbooks_complete)
    AND (NOT filters ? 'hangared' OR a.hangared)
    AND (NOT filters ? 'featuredOnly' OR a.featured)
    AND (NOT filters ? 'tboPctMin' OR a.tbo_remaining >= (filters->>'tboPctMin')::numeric)
    AND ((filters ? 'dealerOnly') = (filters ? 'privateOnly')
      OR (filters ? 'dealerOnly' AND a.dealer_id IS NOT NULL)
      OR (filters ? 'privateOnly' AND a.dealer_id IS NULL AND a.seller_abn_verified IS NOT TRUE))
    AND (NOT filters ? 'search' OR a.title ILIKE '%'||(filters->>'search')||'%'
      OR a.manufacturer ILIKE '%'||(filters->>'search')||'%' OR a.model ILIKE '%'||(filters->>'search')||'%')
 ), counted AS (
  SELECT facet,option,count(*) n FROM matched m CROSS JOIN LATERAL (VALUES
    ('categoryCounts',m.category::text),
    ('makeCounts',m.manufacturer::text),
    ('modelCounts',m.model::text),
    ('stateCounts',m.state::text),
    ('countryCounts',m.country::text),
    ('conditionCounts',m.condition::text),
    ('engineCountCounts',m.engine_count::text),
    ('engineTypeCounts',m.engine_type::text),
    ('engineMakeCounts',m.engine_make::text),
    ('avSuiteCounts',m.avionics_suite::text),
    ('autopilotCounts',m.autopilot::text),
    ('damageCounts',m.damage_history::text)
  ) f(facet,option)
  WHERE option IS NOT NULL AND (cardinality(misses)=0 OR misses=ARRAY[facet])
  GROUP BY facet,option
 ), grouped AS (SELECT facet,jsonb_object_agg(option,n) options FROM counted GROUP BY facet)
 SELECT coalesce(jsonb_object_agg(facet,options),'{}') ||
   jsonb_build_object('total',(SELECT count(*) FROM matched WHERE cardinality(misses)=0)) FROM grouped;
$$;
REVOKE ALL ON FUNCTION public.aircraft_facet_counts(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aircraft_facet_counts(jsonb) TO anon,authenticated,service_role;
COMMIT;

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

-- Requires buyer alerts and delivery. Signed provider outcomes only.
BEGIN;
CREATE TABLE IF NOT EXISTS public.email_delivery_outcomes (
  message_hash text NOT NULL CHECK (message_hash ~ '^[0-9a-f]{64}$'),
  kind text NOT NULL CHECK (kind IN ('delivered','delayed','failed','bounce_review','hard_bounce','complaint','suppressed')),
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(message_hash,kind)
);
CREATE INDEX IF NOT EXISTS fs_mail_feedback_recent ON public.email_delivery_outcomes(received_at);
ALTER TABLE public.email_delivery_outcomes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_delivery_outcomes FROM PUBLIC,anon,authenticated,service_role;

-- One recipient per app message. The provider may replay events out of order.
-- A delivery receipt never releases a hold or reactivates a permission.
CREATE OR REPLACE FUNCTION public.fs_record_mail_outcome(
  message_hash text, outcome text, occurred_at timestamptz, mailbox_hash text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  cause text := CASE outcome WHEN 'hard_bounce' THEN 'bounce' WHEN 'complaint' THEN 'complaint'
                WHEN 'suppressed' THEN 'manual' END;
BEGIN
  IF message_hash IS NULL OR message_hash !~ '^[0-9a-f]{64}$' OR occurred_at IS NULL OR NOT isfinite(occurred_at)
    OR outcome IS NULL OR outcome NOT IN ('delivered','delayed','failed','bounce_review','hard_bounce','complaint','suppressed')
    OR (cause IS NULL) <> (mailbox_hash IS NULL) OR mailbox_hash !~ '^[0-9a-f]{64}$'
  THEN RETURN false; END IF;
  INSERT INTO public.email_delivery_outcomes(message_hash,kind,occurred_at)
    VALUES(message_hash,outcome,occurred_at) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR cause IS NULL THEN RETURN true; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(mailbox_hash,0));
  UPDATE public.buyer_alerts SET email=NULL,suppressed_at=now(),suppression_reason=cause
    WHERE email_hash=mailbox_hash AND suppressed_at IS NULL;
  INSERT INTO public.email_suppressions(email_hash,scope,reason)
    VALUES(mailbox_hash,'all',cause) ON CONFLICT DO NOTHING;
  UPDATE public.email_permissions SET withdrawn_at=greatest(now(),consented_at)
    WHERE email_hash=mailbox_hash AND withdrawn_at IS NULL;
  RETURN true;
END $$;

-- Count each event kind once per message, using time received so late
-- provider notifications remain visible to the next support shift.
CREATE OR REPLACE FUNCTION public.fs_mail_outcomes_24h() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object(
    'delivered',count(*) FILTER (WHERE kind='delivered'),
    'delayed',count(*) FILTER (WHERE kind='delayed'),
    'failed',count(*) FILTER (WHERE kind='failed'),
    'bounce_review',count(*) FILTER (WHERE kind='bounce_review'),
    'hard_bounce',count(*) FILTER (WHERE kind='hard_bounce'),
    'complaint',count(*) FILTER (WHERE kind='complaint'),
    'suppressed',count(*) FILTER (WHERE kind='suppressed')
  ) FROM public.email_delivery_outcomes WHERE received_at>=now()-interval '24 hours'
$$;
REVOKE ALL ON FUNCTION public.fs_record_mail_outcome(text,text,timestamptz,text),public.fs_mail_outcomes_24h()
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_record_mail_outcome(text,text,timestamptz,text),public.fs_mail_outcomes_24h()
  TO service_role;
COMMIT;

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

-- Before rollout, review legacy active rows with NULL expires_at under
-- the approved operator process. They cannot accept enquiries. Treat them
-- as unavailable until separately reviewed. Never invent renewal dates.
-- This migration changes no aircraft data and leaves owner/admin reads,
-- the market switch and sold pages intact.
BEGIN;
DROP POLICY IF EXISTS "Live listings are public" ON public.aircraft;
CREATE POLICY "Live listings are public" ON public.aircraft
  FOR SELECT TO anon, authenticated
  USING (status='sold' OR (status='active' AND expires_at>now()));

-- Invoker RPCs also run for owners and admins who can read expired stock.
-- An ABN-checked business awaiting a public badge is not a private owner.
-- A row counts towards every facet if all filters match. If it misses
-- exactly one dimension, count it only for that dimension's alternatives.
CREATE OR REPLACE FUNCTION public.aircraft_facet_counts(filters jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH matched AS MATERIALIZED (
  SELECT a.category,a.manufacturer,a.model,a.state,a.country,a.condition,a.engine_count,a.engine_type,a.engine_make,a.avionics_suite,a.autopilot,a.damage_history,
    array_remove(ARRAY[
      CASE WHEN filters ? 'categories' AND NOT coalesce((filters->'categories') ? a.category::text,false) THEN 'categoryCounts' END,
      CASE WHEN filters ? 'manufacturers' AND NOT coalesce((filters->'manufacturers') ? a.manufacturer::text,false) THEN 'makeCounts' END,
      CASE WHEN filters ? 'models' AND NOT coalesce((filters->'models') ? a.model::text,false) THEN 'modelCounts' END,
      CASE WHEN filters ? 'states' AND NOT coalesce((filters->'states') ? a.state::text,false) THEN 'stateCounts' END,
      CASE WHEN filters ? 'countries' AND NOT coalesce((filters->'countries') ? a.country::text,false) THEN 'countryCounts' END,
      CASE WHEN filters ? 'conditions' AND NOT coalesce((filters->'conditions') ? a.condition::text,false) THEN 'conditionCounts' END,
      CASE WHEN filters ? 'engineCounts' AND NOT coalesce((filters->'engineCounts') ? a.engine_count::text,false) THEN 'engineCountCounts' END,
      CASE WHEN filters ? 'engineTypes' AND NOT coalesce((filters->'engineTypes') ? a.engine_type::text,false) THEN 'engineTypeCounts' END,
      CASE WHEN filters ? 'engineMakes' AND NOT coalesce((filters->'engineMakes') ? a.engine_make::text,false) THEN 'engineMakeCounts' END,
      CASE WHEN filters ? 'avionicsSuites' AND NOT coalesce((filters->'avionicsSuites') ? a.avionics_suite::text,false) THEN 'avSuiteCounts' END,
      CASE WHEN filters ? 'autopilots' AND NOT coalesce((filters->'autopilots') ? a.autopilot::text,false) THEN 'autopilotCounts' END,
      CASE WHEN filters ? 'damageHistory' AND NOT coalesce((filters->'damageHistory') ? a.damage_history::text,false) THEN 'damageCounts' END
    ],NULL) misses
  FROM public.aircraft a WHERE a.status='active' AND a.expires_at>now()
    AND (NOT filters ? 'minPrice' OR a.price >= (filters->>'minPrice')::numeric)
    AND (NOT filters ? 'maxPrice' OR a.price <= (filters->>'maxPrice')::numeric)
    AND (NOT filters ? 'yearFrom' OR a.year >= (filters->>'yearFrom')::numeric)
    AND (NOT filters ? 'yearTo' OR a.year <= (filters->>'yearTo')::numeric)
    AND (NOT filters ? 'maxHours' OR a.ttaf <= (filters->>'maxHours')::numeric)
    AND (NOT filters ? 'cruiseMin' OR a.cruise_kts >= (filters->>'cruiseMin')::numeric)
    AND (NOT filters ? 'rangeMin' OR a.range_nm >= (filters->>'rangeMin')::numeric)
    AND (NOT filters ? 'usefulLoadMin' OR a.useful_load >= (filters->>'usefulLoadMin')::numeric)
    AND (NOT filters ? 'fuelBurnMax' OR a.fuel_burn <= (filters->>'fuelBurnMax')::numeric)
    AND (NOT filters ? 'mtowMin' OR a.mtow >= (filters->>'mtowMin')::numeric)
    AND (NOT filters ? 'mtowMax' OR a.mtow <= (filters->>'mtowMax')::numeric)
    AND (NOT filters ? 'ceilingMin' OR a.service_ceiling >= (filters->>'ceilingMin')::numeric)
    AND (NOT filters ? 'smohMax' OR a.eng_hours <= (filters->>'smohMax')::numeric)
    AND (NOT filters ? 'ownerMaxCount' OR a.owner_count <= (filters->>'ownerMaxCount')::numeric)
    AND (NOT filters ? 'ifrOnly' OR a.ifr)
    AND (NOT filters ? 'glassOnly' OR a.glass_cockpit)
    AND (NOT filters ? 'retractable' OR a.retractable)
    AND (NOT filters ? 'pressurised' OR a.pressurised)
    AND (NOT filters ? 'adsbIn' OR a.adsb_in)
    AND (NOT filters ? 'adsbOut' OR a.adsb_out)
    AND (NOT filters ? 'synVis' OR a.syn_vis)
    AND (NOT filters ? 'deIce' OR a.de_ice)
    AND (NOT filters ? 'airCon' OR a.air_con)
    AND (NOT filters ? 'cargoDoor' OR a.cargo_door)
    AND (NOT filters ? 'parachute' OR a.parachute)
    AND (NOT filters ? 'logbooksComplete' OR a.logbooks_complete)
    AND (NOT filters ? 'hangared' OR a.hangared)
    AND (NOT filters ? 'featuredOnly' OR a.featured)
    AND (NOT filters ? 'tboPctMin' OR a.tbo_remaining >= (filters->>'tboPctMin')::numeric)
    AND ((filters ? 'dealerOnly') = (filters ? 'privateOnly')
      OR (filters ? 'dealerOnly' AND a.dealer_id IS NOT NULL)
      OR (filters ? 'privateOnly' AND a.dealer_id IS NULL AND a.seller_abn_verified IS NOT TRUE))
    AND (NOT filters ? 'search' OR a.title ILIKE '%'||(filters->>'search')||'%'
      OR a.manufacturer ILIKE '%'||(filters->>'search')||'%' OR a.model ILIKE '%'||(filters->>'search')||'%')
 ), counted AS (
  SELECT facet,option,count(*) n FROM matched m CROSS JOIN LATERAL (VALUES
    ('categoryCounts',m.category::text),
    ('makeCounts',m.manufacturer::text),
    ('modelCounts',m.model::text),
    ('stateCounts',m.state::text),
    ('countryCounts',m.country::text),
    ('conditionCounts',m.condition::text),
    ('engineCountCounts',m.engine_count::text),
    ('engineTypeCounts',m.engine_type::text),
    ('engineMakeCounts',m.engine_make::text),
    ('avSuiteCounts',m.avionics_suite::text),
    ('autopilotCounts',m.autopilot::text),
    ('damageCounts',m.damage_history::text)
  ) f(facet,option)
  WHERE option IS NOT NULL AND (cardinality(misses)=0 OR misses=ARRAY[facet])
  GROUP BY facet,option
 ), grouped AS (SELECT facet,jsonb_object_agg(option,n) options FROM counted GROUP BY facet)
 SELECT coalesce(jsonb_object_agg(facet,options),'{}') ||
   jsonb_build_object('total',(SELECT count(*) FROM matched WHERE cardinality(misses)=0)) FROM grouped;
$$;
REVOKE ALL ON FUNCTION public.aircraft_facet_counts(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aircraft_facet_counts(jsonb) TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fs_seller_totals() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH mine AS (SELECT id,status,view_count,created_at,specs,expires_at FROM public.aircraft WHERE user_id=(SELECT auth.uid())),
      inbox AS (SELECT e.status FROM public.enquiries e JOIN mine ON mine.id=e.aircraft_id)
 SELECT jsonb_build_object(
   'listings',count(*),'activeListings',count(*) FILTER(WHERE status='active' AND expires_at>now()),
   'pendingListings',count(*) FILTER(WHERE status='pending' AND specs->>'photos_pending' IS DISTINCT FROM 'true'),
   'aged',count(*) FILTER(WHERE status='active' AND expires_at>now() AND created_at<=now()-interval '45 days'),
   'totalViews',coalesce(sum(view_count),0),
   'newEnquiries',(SELECT count(*) FROM inbox WHERE status='new'),
   'open',(SELECT count(*) FROM inbox WHERE status NOT IN ('sold','archived','spam')),
   'messages',(SELECT count(*) FROM inbox WHERE status<>'spam')
 ) FROM mine;
$$;
REVOKE ALL ON FUNCTION public.fs_seller_totals() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fs_seller_totals() TO authenticated;

-- Apply the same rule to reports during the service-role write.
CREATE OR REPLACE FUNCTION public.fs_guard_submission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  item uuid;
  partner public.affiliates;
  aircraft public.aircraft;
BEGIN
  IF NOT public.fs_is_privileged() THEN RAISE EXCEPTION 'submission_denied'; END IF;
  IF TG_TABLE_NAME='enquiries' THEN
    IF NEW.type='contact' AND NEW.aircraft_id IS NULL AND NEW.finance_status IS NULL THEN RETURN NEW; END IF;
    IF NEW.type IS DISTINCT FROM 'enquiry' OR NEW.aircraft_id IS NULL OR NEW.finance_status IS NOT NULL THEN
      RAISE EXCEPTION 'submission_denied';
    END IF;
  END IF;
  PERFORM FROM public.market_release WHERE singleton AND is_open FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;

  IF TG_TABLE_NAME='affiliate_leads' THEN
    IF NEW.consent_version IS DISTINCT FROM 'referral-v1' THEN RAISE EXCEPTION 'submission_denied'; END IF;
    SELECT a.* INTO partner FROM public.affiliates a
      JOIN public.affiliate_authorisations r ON r.affiliate_id=a.id
      WHERE a.id=NEW.affiliate_id AND a.status='active' AND r.id=NEW.authorisation_id
        AND r.revoked_at IS NULL AND r.approved_at<=clock_timestamp() AND r.expires_at>clock_timestamp()
      FOR SHARE OF a,r;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    PERFORM FROM public.profiles p JOIN auth.users u ON p.id=u.id
      WHERE p.id=NEW.user_id AND p.suspended_at IS NULL AND u.email_confirmed_at IS NOT NULL
        AND lower(u.email)=NEW.user_email FOR SHARE OF p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    NEW.consented_at := clock_timestamp();
    item := NEW.listing_id;
  ELSE
    item := NEW.aircraft_id;
  END IF;

  -- Allow safety reports on published sold pages, even after expiry.
  IF TG_TABLE_NAME='listing_reports' THEN
    PERFORM FROM public.aircraft WHERE id=item
      AND (status='sold' OR (status='active' AND expires_at>clock_timestamp())) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    RETURN NEW;
  END IF;
  IF item IS NOT NULL THEN
    SELECT a.* INTO aircraft FROM public.aircraft a
      JOIN public.profiles p ON p.id=a.user_id JOIN auth.users u ON u.id=p.id
      WHERE a.id=item AND a.status='active' AND a.expires_at>clock_timestamp()
        AND p.suspended_at IS NULL AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
      FOR SHARE OF a,p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
  END IF;
  IF TG_TABLE_NAME='affiliate_leads' THEN
    IF aircraft.user_id=NEW.user_id
      OR (partner.min_listing_price IS NOT NULL AND (aircraft.price>=partner.min_listing_price) IS NOT TRUE)
      OR (partner.max_listing_price IS NOT NULL AND (aircraft.price<=partner.max_listing_price) IS NOT TRUE)
      OR (cardinality(partner.categories)>0 AND (aircraft.category=ANY(partner.categories)) IS NOT TRUE)
      OR (cardinality(partner.states)>0 AND (aircraft.state=ANY(partner.states)) IS NOT TRUE)
    THEN RAISE EXCEPTION 'submission_denied'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_guard_submission() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
