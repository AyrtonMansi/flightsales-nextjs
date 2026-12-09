import 'server-only';
import { cache } from 'react';
import { initialFilters, searchParamsToFilters, toQueryFilters } from '../filterReducer';
import { SEARCH_PAGE_SIZE } from '../aircraftQuery';
import { searchListings, countActiveListings } from './listings';

// Next hands a route its query as an object; the search code speaks
// URLSearchParams. Repeated keys keep their first value.
export function toQueryString(searchParams = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams || {})) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === 'string' && first !== '') params.set(key, first);
  }
  return params.toString();
}

export function pageFromQuery(queryString) {
  const n = Number.parseInt(new URLSearchParams(queryString).get('page') || '1', 10);
  return Number.isFinite(n) && n > 0 && n < 100000 ? n : 1;
}

// Runs the same search the browser would for this query string, so the HTML
// ships with results in place. `initialData` is null when the database is
// unreachable — the page then renders its loading state and the browser
// fetches as usual.
// `cache` shares one query between generateMetadata and the page render.
export const loadSearch = cache(async (queryString) => {
  const params = new URLSearchParams(queryString);
  const state = searchParamsToFilters(params, initialFilters);
  const page = pageFromQuery(queryString);
  const [initialData, catalogueTotal] = await Promise.all([
    searchListings({
      ...toQueryFilters(state),
      search: state.search || undefined,
      page,
      pageSize: SEARCH_PAGE_SIZE,
    }),
    countActiveListings(),
  ]);
  return { state, page, initialData, catalogueTotal };
});
