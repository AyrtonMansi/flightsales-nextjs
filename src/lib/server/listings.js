import 'server-only';
import { cache } from 'react';
import { getPublicClient } from './supabase';
import { CARD_SELECT, LISTING_SELECT, searchKey, searchAircraft, applyAircraftFilters } from '../aircraftQuery';

// A missing record is distinct from an unavailable database. Detail routes
// throw on failed reads so ISR never replaces a good page with a cached 404.
function logFailure(scope, error) {
  console.error(`[server:${scope}]`, error?.message || error);
}

export async function searchListings(filters) {
  const client = getPublicClient();
  if (!client) return null;
  try {
    return await publicRead(searchKey(filters),()=>searchAircraft(client, filters));
  } catch (error) {
    logFailure('searchListings', error);
    return null;
  }
}

// Short, bounded per-instance coalescing for anonymous reads only. Never
// cache rejected promises, account data or individual listing lookups.
const publicReads = new Map();
function publicRead(key,load) {
  const entry=publicReads.get(key);
  if(entry && Date.now()<entry.expires) return entry.value;
  if(publicReads.size>=128) publicReads.delete(publicReads.keys().next().value);
  const value=load().catch(error=>{
    if(publicReads.get(key)?.value===value) publicReads.delete(key);
    throw error;
  });
  publicReads.set(key,{value,expires:Date.now()+10000});
  return value;
}

export const countActiveListings = cache(async () => {
  const client=getPublicClient();
  if(!client) return 0;
  return publicRead('total',async()=>{
    const {count,error}=await client.from('aircraft').select('id',{count:'exact',head:true}).eq('status','active');
    if(error) throw error;
    return count||0;
  }).catch(()=>null);
});

export const fetchListing = cache(async (id) => {
  const client = getPublicClient();
  if (!client || !id) return null;
  try {
    const { data, error } = await client.from('aircraft').select(LISTING_SELECT).eq('id', id).maybeSingle();
    if (error) throw error;
    return data || null;
  } catch (error) {
    logFailure('fetchListing', error);
    throw new Error('Listing temporarily unavailable');
  }
});

export async function fetchSimilarListings(listing, limit = 3) {
  const client = getPublicClient();
  if (!client || !listing?.category) return [];
  try {
    const { data, error } = await applyAircraftFilters(
      client.from('aircraft').select(CARD_SELECT),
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
      applyAircraftFilters(client.from('aircraft').select(CARD_SELECT), { featuredOnly: true, limit: 3 }),
      applyAircraftFilters(client.from('aircraft').select(CARD_SELECT), { limit: 6 }),
      countActiveListings(),
      client.from('dealers').select('*').eq('verified', true).order('rating', { ascending: false }).limit(6),
      client.from('news_articles').select('*').eq('published', true).order('date', { ascending: false }).limit(3),
    ]);
    if(featured.error || latest.error || dealers.error || news.error) throw new Error('Home inventory unavailable');
    return {
      featured: featured.data || [],
      latest: latest.data || [],
      totalListings: total,
      dealers: dealers.data || [],
      news: news.data || [],
    };
  } catch (error) {
    logFailure('fetchHomeData', error);
    throw new Error('Marketplace temporarily unavailable');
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
    throw new Error('Dealer temporarily unavailable');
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
