import { initialFilters } from './filterReducer';

// Both hero controls and natural-language search enter the same filter model.
export function searchSeed(parsed = {}, base = initialFilters) {
  // An empty parser field carries no intent to clear a manual constraint.
  parsed = Object.fromEntries(Object.entries(parsed).filter(([key, v]) =>
    key === 'query' || (v !== '' && v !== false && v != null)));
  const next = {
    ...base,
    search: parsed.query ?? base.search,
    categories: parsed.cat ? [parsed.cat] : base.categories,
    manufacturers: parsed.make ? [parsed.make] : base.manufacturers,
    states: parsed.state ? [parsed.state] : base.states,
    countries: parsed.country ? [parsed.country] : base.countries,
    conditions: parsed.cond ? [parsed.cond] : base.conditions,
    minPrice: parsed.minPrice ?? parsed.priceFrom ?? base.minPrice,
    maxPrice: parsed.maxPrice ?? parsed.priceTo ?? base.maxPrice,
    yearFrom: parsed.yearFrom ?? base.yearFrom,
    yearTo: parsed.yearTo ?? base.yearTo,
    maxHours: parsed.maxHours ?? base.maxHours,
    ifrOnly: parsed.ifrOnly ?? base.ifrOnly,
    glassOnly: parsed.glassOnly ?? base.glassOnly,
  };
  for (const [low, high] of [
    ['minPrice', 'maxPrice'],
    ['yearFrom', 'yearTo'],
  ]) {
    if (next[low] !== '' && next[high] !== '' && Number(next[low]) > Number(next[high])) {
      [next[low], next[high]] = [next[high], next[low]];
    }
  }
  return next;
}
