import { useState, useEffect, useCallback } from 'react';
import { authedFetch, authedPostJson } from '../authedFetch';
import { showToast } from '../toast';
import { supabase } from '../supabase';

// Affiliate partners — public-read of active partners (used by listing
// detail CTAs and the /partners directory) + admin CRUD + admin lead
// pipeline.

export function useActiveAffiliates(filters = {}) {
  const { type, listingPrice, listingCategory, listingState } = filters;
  const [affiliates, setAffiliates] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        // Reads the column-limited `affiliates_public` view, never the base
        // table. The base table mixes in api_credential_secret,
        // lead_webhook_url, commission_pct, contract_url and contact_email
        // — a `.select('*')` here (what this used to do) shipped all of
        // them to any anonymous visitor. The view also bakes in the
        // status='active' filter, so it can't be dropped by accident.
        // Current owner approval is enforced by 2026_12_17_enquiry_guard.sql.
        let q = supabase
          .from('affiliates_public')
          .select('id, slug, name, type, logo_url, website_url, description, cta_text, min_listing_price, max_listing_price, categories, states, display_priority, authorisation_id, disclosure')
          .order('display_priority', { ascending: true });
        if (type) q = q.eq('type', type);
        const { data } = await q;
        if (cancelled) return;
        // Apply listing-context filters client-side — they're cheap and
        // letting Postgres handle every combo would mean N queries.
        const filtered = (data || []).filter((a) => {
          if (!a.authorisation_id || !a.disclosure) return false;
          if (listingPrice == null && (a.min_listing_price != null || a.max_listing_price != null)) return false;
          if (listingPrice != null) {
            if (a.min_listing_price != null && listingPrice < a.min_listing_price) return false;
            if (a.max_listing_price != null && listingPrice > a.max_listing_price) return false;
          }
          if (a.categories?.length && !a.categories.includes(listingCategory)) return false;
          if (a.states?.length && !a.states.includes(listingState)) return false;
          return true;
        });
        setAffiliates(filtered);
      } catch {
        if (!cancelled) setAffiliates([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [type, listingPrice, listingCategory, listingState]);

  return { affiliates, loading };
}

// Admin-side hook — returns ALL affiliates regardless of status, plus
// CRUD helpers. Gated by RLS to admin role.
async function readPartners(leads=false) {
  const rows = [];
  while (true) {
    const res = await authedFetch('/api/admin/partners?offset='+rows.length+(leads?'&leads=1':''));
    if (!res.ok) throw new Error('Partners unavailable');
    const {data} = await res.json();
    rows.push(...data);
    if(data.length<100) return rows;
  }
}

async function mutate(action,id,patch) {
  const {res,json} = await authedPostJson('/api/admin/partners',{action,id,patch});
  if (!res.ok) throw new Error(json?.error || 'Could not save changes');
  return json.data;
}

export function useAffiliates() {
  const [affiliates, setAffiliates] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      setAffiliates(await readPartners());
    } catch { showToast('Partners unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const create = async (patch) => {
    const data = await mutate('create',null,patch);
    setAffiliates((prev) => [data, ...prev]);
    return data;
  };

  const update = async (id, patch) => {
    const data = await mutate('update',id,patch);
    setAffiliates((prev) => prev.map((a) => a.id === id ? data : a));
    return data;
  };

  const remove = async (id) => {
    await mutate('remove',id);
    setAffiliates((prev) => prev.filter((a) => a.id !== id));
  };

  return { affiliates, loading, refetch: fetchAll, create, update, remove };
}

// Admin lead pipeline. Returns leads joined with their affiliate name
// for display, plus a status updater.
export function useAffiliateLeads() {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      // Safety cap, not real pagination — leads are an append-only log
      // that will keep growing, unlike affiliates itself (curated,
      // bounded reference data).
      setLeads(await readPartners(true));
    } catch { showToast('Leads unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const updateStatus = async (id, patch) => {
    const data = await mutate('lead',id,patch).catch(()=>null);
    if (!data) return showToast('Could not save lead.');
    setLeads((prev) => prev.map((l) => l.id === id ? data : l));
    return data;
  };

  return { leads, loading, refetch: fetchAll, updateStatus };
}
