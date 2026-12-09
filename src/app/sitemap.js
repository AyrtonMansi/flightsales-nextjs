import { getPublicClient } from '@/lib/server/supabase';
import { fetchInventoryIndex } from '@/lib/server/listings';
import { SITE_URL, listingPath, dealerPath } from '@/lib/routes';
import {
  AIRCRAFT_TYPES, STATE_NAMES, typePath, statePath, makePath, modelPath,
  makeForName, familyForModel,
} from '@/lib/landing';

// Rebuilt at most hourly. Lists only URLs that resolve: static pages, every
// live listing, verified dealers, published articles, and the search landing
// pages that currently have stock.
export const revalidate = 3600;

const url = (path) => `${SITE_URL}${path === '/' ? '' : path}`;

export default async function sitemap() {
  const now = new Date();

  const entries = [
    { url: url('/'), changeFrequency: 'daily', priority: 1.0 },
    { url: url('/buy'), changeFrequency: 'daily', priority: 0.9 },
    { url: url('/sell'), changeFrequency: 'weekly', priority: 0.7 },
    { url: url('/dealers'), changeFrequency: 'weekly', priority: 0.7 },
    { url: url('/news'), changeFrequency: 'weekly', priority: 0.6 },
    { url: url('/pricing'), changeFrequency: 'monthly', priority: 0.5 },
    { url: url('/partners'), changeFrequency: 'monthly', priority: 0.5 },
    { url: url('/about'), changeFrequency: 'monthly', priority: 0.4 },
    { url: url('/contact'), changeFrequency: 'monthly', priority: 0.4 },
    { url: url('/refunds'), changeFrequency: 'yearly', priority: 0.2 },
    { url: url('/terms'), changeFrequency: 'yearly', priority: 0.2 },
    { url: url('/privacy'), changeFrequency: 'yearly', priority: 0.2 },
  ].map((entry) => ({ ...entry, lastModified: now }));

  const supabase = getPublicClient();
  if (!supabase) return entries;

  try {
    const [inventory, listings, articles, dealers] = await Promise.all([
      fetchInventoryIndex(),
      supabase.from('aircraft')
        .select('id, title, year, manufacturer, model, city, state, updated_at')
        .eq('status', 'active').order('updated_at', { ascending: false }).limit(45000),
      supabase.from('news_articles').select('id, slug, date').eq('published', true),
      supabase.from('dealers').select('id').eq('verified', true),
    ]);

    // Landing pages with stock.
    for (const type of AIRCRAFT_TYPES) {
      if (type.categories.some((category) => inventory.categories[category])) {
        entries.push({ url: url(typePath(type.slug)), changeFrequency: 'daily', priority: 0.8, lastModified: now });
      }
    }
    for (const code of Object.keys(STATE_NAMES)) {
      if (inventory.states[code]) {
        entries.push({ url: url(statePath(code)), changeFrequency: 'daily', priority: 0.7, lastModified: now });
      }
    }
    const modelPages = new Set();
    for (const name of Object.keys(inventory.manufacturers)) {
      const make = makeForName(name);
      if (make) entries.push({ url: url(makePath(make.slug)), changeFrequency: 'daily', priority: 0.8, lastModified: now });
    }
    for (const [manufacturer, model] of inventory.models) {
      const make = makeForName(manufacturer);
      const family = make && familyForModel(make.slug, model);
      if (family) modelPages.add(modelPath(make.slug, family.slug));
    }
    for (const path of modelPages) {
      entries.push({ url: url(path), changeFrequency: 'daily', priority: 0.7, lastModified: now });
    }

    for (const listing of listings.data || []) {
      entries.push({
        url: url(listingPath(listing)),
        lastModified: listing.updated_at ? new Date(listing.updated_at) : now,
        changeFrequency: 'weekly',
        priority: 0.8,
      });
    }
    for (const article of articles.data || []) {
      entries.push({
        url: url(`/news/${encodeURIComponent(article.slug || article.id)}`),
        lastModified: article.date ? new Date(article.date) : now,
        changeFrequency: 'monthly',
        priority: 0.6,
      });
    }
    for (const dealer of dealers.data || []) {
      entries.push({ url: url(dealerPath(dealer)), lastModified: now, changeFrequency: 'weekly', priority: 0.6 });
    }
  } catch (error) {
    console.error('[sitemap]', error?.message || error);
  }
  return entries;
}
