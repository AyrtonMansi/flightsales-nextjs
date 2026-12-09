import 'server-only';
import { cache } from 'react';
import { getPublicClient } from './supabase';
import { LISTING_SELECT, searchAircraft, applyAircraftFilters } from '../aircraftQuery';

// Server-side reads of public marketplace data. Every function returns a
// plain value and never throws: a database outage degrades a page to its
// empty/loading state (the browser then retries) instead of a 500.

function logFailure(scope, error) {
  console.error(`[server:${scope}]`, error?.message || error);
}

export async function searchListings(filters) {
  const client = getPublicClient();
  // The engine-life filter is applied in the browser over the full result
  // set (see aircraftQuery.js), so there is no paged result to pre-render.
  if (!client || filters?.tboPctMin) return null;
  try {
    return await searchAircraft(client, filters);
  } catch (error) {
    logFailure('searchListings', error);
    return null;
  }
}

export const countActiveListings = cache(async () => {
  const client = getPublicClient();
  if (!client) return 0;
  try {
    const { count, error } = await client
      .from('aircraft').select('id', { count: 'exact', head: true }).eq('status', 'active');
    if (error) throw error;
    return count || 0;
  } catch (error) {
    logFailure('countActiveListings', error);
    return 0;
  }
});

// `cache` dedupes the lookup between generateMetadata and the page render.
export const fetchListing = cache(async (id) => {
  const client = getPublicClient();
  if (!client || !id) return null;
  try {
    const { data, error } = await client.from('aircraft').select(LISTING_SELECT).eq('id', id).maybeSingle();
    if (error) throw error;
    return data || null;
  } catch (error) {
    logFailure('fetchListing', error);
    return null;
  }
});

export async function fetchSimilarListings(listing, limit = 3) {
  const client = getPublicClient();
  if (!client || !listing?.category) return [];
  try {
    const { data, error } = await applyAircraftFilters(
      client.from('aircraft').select(LISTING_SELECT),
      { category: listing.category, excludeId: listing.id, limit },
    );
    if (error) throw error;
    return data || [];
  } catch (error) {
    logFailure('fetchSimilarListings', error);
    return [];
  }
}

export async function fetchHomeData() {
  const client = getPublicClient();
  const empty = { featured: [], latest: [], totalListings: 0, dealers: [], news: [] };
  if (!client) return empty;
  try {
    const [featured, latest, total, dealers, news] = await Promise.all([
      applyAircraftFilters(client.from('aircraft').select(LISTING_SELECT), { featuredOnly: true, limit: 3 }),
      applyAircraftFilters(client.from('aircraft').select(LISTING_SELECT), { limit: 6 }),
      countActiveListings(),
      client.from('dealers').select('*').eq('verified', true).order('rating', { ascending: false }).limit(6),
      client.from('news_articles').select('*').eq('published', true).order('date', { ascending: false }).limit(3),
    ]);
    return {
      featured: featured.data || [],
      latest: latest.data || [],
      totalListings: total,
      dealers: dealers.data || [],
      news: news.data || [],
    };
  } catch (error) {
    logFailure('fetchHomeData', error);
    return empty;
  }
}

export const fetchDealer = cache(async (id) => {
  const client = getPublicClient();
  if (!client || !id) return null;
  try {
    const { data, error } = await client.from('dealers').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data || null;
  } catch (error) {
    logFailure('fetchDealer', error);
    return null;
  }
});

export async function fetchDealers() {
  const client = getPublicClient();
  if (!client) return null;
  try {
    const { data, error } = await client.from('dealers').select('*').eq('verified', true).order('rating', { ascending: false });
    if (error) throw error;
    return data || [];
  } catch (error) {
    logFailure('fetchDealers', error);
    return null;
  }
}

export async function fetchNews(limit = 20) {
  const client = getPublicClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('news_articles').select('*').eq('published', true).order('date', { ascending: false }).limit(limit);
    if (error) throw error;
    return data || [];
  } catch (error) {
    logFailure('fetchNews', error);
    return null;
  }
}

// What the catalogue currently holds, by manufacturer / category / state.
// Drives which landing pages are worth indexing and linking to: a page with
// no stock is still reachable, but is kept out of the sitemap and noindexed.
export const fetchInventoryIndex = cache(async () => {
  const client = getPublicClient();
  const index = { total: 0, manufacturers: {}, categories: {}, states: {}, models: [] };
  if (!client) return index;
  try {
    const { data, error } = await client
      .from('aircraft').select('manufacturer, model, category, state').eq('status', 'active').limit(10000);
    if (error) throw error;
    for (const row of data || []) {
      index.total += 1;
      if (row.manufacturer) index.manufacturers[row.manufacturer] = (index.manufacturers[row.manufacturer] || 0) + 1;
      if (row.category) index.categories[row.category] = (index.categories[row.category] || 0) + 1;
      if (row.state) index.states[row.state] = (index.states[row.state] || 0) + 1;
      if (row.manufacturer && row.model) index.models.push([row.manufacturer, row.model]);
    }
  } catch (error) {
    logFailure('fetchInventoryIndex', error);
  }
  return index;
});
