'use client';
import { useReducer, useEffect, useMemo, useState, useRef } from 'react';
import { Icons } from '../Icons';
import { useApp } from '../AppProvider';
import { Trail } from '../Breadcrumbs';
import ListingCard from '../ListingCard';
import EnquiryModal from '../EnquiryModal';
import QuickLookModal from '../QuickLookModal';
import { useAircraft } from '../../lib/hooks/aircraft';
import { useRotatingPlaceholder, AI_SEARCH_EXAMPLES } from '../../lib/useRotatingPlaceholder';
import { parseAiQuery } from '../../lib/parseAiQuery';
import CardSkeleton from '../CardSkeleton';
import MobileFilterSheet from '../MobileFilterSheet';
import EmptyState from '../EmptyState';
import FilterColumn from '../filters/FilterColumn';
import ActiveFilterChips from '../filters/ActiveFilterChips';
import { track } from '../../lib/analytics';
import {
  initialFilters, filterReducer, toQueryFilters, countActiveTotal,
  filtersToSearchParams, searchParamsToFilters,
} from '../../lib/filterReducer';
import { SEARCH_PAGE_SIZE, searchKey } from '../../lib/aircraftQuery';
import { searchSeed } from '../../lib/searchSeed';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

const PAGE_SIZE = SEARCH_PAGE_SIZE;

function readPage(params) {
  const n = Number.parseInt(params.get('page') || '1', 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

// Search results. The URL is the source of truth: the server parses it,
// renders the first page of results into the HTML and hands the same query
// string + rows down here, so the first paint is already populated and every
// filter state is a shareable, crawlable address.
//
// `landing` (optional) is a search landing page definition from
// lib/landing.js — same experience, pre-filtered, with its own heading and
// URL while the visitor has not changed the filters.
const BuyPage = ({ initialQuery = '', initialData = null, catalogueTotal = null, landing = null }) => {
  const router = useRouter();
  const { user, savedIds, onSave, openListing } = useApp();
  const initialParams = useMemo(() => new URLSearchParams(initialQuery), [initialQuery]);

  const [committed, commit] = useReducer(
    filterReducer,
    undefined,
    () => searchParamsToFilters(initialParams, initialFilters),
  );
  const [resultPage, setResultPage] = useState(() => readPage(initialParams));
  const [sideOpen, setSideOpen] = useState(false);
  const [quickLook, setQuickLook] = useState(null);
  const [enquireFor, setEnquireFor] = useState(null);
  // Reparse each edit against the filters that preceded this draft. A
  // half-typed make or price must never become a sticky filter.
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState(null);
  const state = preview ?? committed;
  const aiQuery = draft ?? state.search;
  useEffect(() => {
    if (draft === null) return;
    const timer = setTimeout(() => {
      setPreview(searchSeed(parseAiQuery(draft), committed));
    }, 300);
    return () => clearTimeout(timer);
  }, [draft, committed]);
  const dispatch = (action) => {
    if (draft !== null) {
      commit({ type: 'HYDRATE', payload: searchSeed(parseAiQuery(draft), committed) });
      setDraft(null);
      setPreview(null);
    }
    commit(action);
  };
  const rotatingPlaceholder = useRotatingPlaceholder(AI_SEARCH_EXAMPLES);
  const resultsRef = useRef(null);

  const filterSignature = filtersToSearchParams(state).toString();
  const onLanding = !!landing && filterSignature === landing.query;

  // Keep the address bar in step with the filters (debounced, replaceState —
  // refining a search should not fill the back stack).
  useEffect(() => {
    const t = setTimeout(() => {
      const params = new URLSearchParams(onLanding ? '' : filterSignature);
      if (resultPage > 1) params.set('page', String(resultPage));
      const qs = params.toString();
      const url = `${onLanding ? landing.path : '/buy'}${qs ? `?${qs}` : ''}`;
      if (url !== window.location.pathname + window.location.search) {
        if (landing && !onLanding) router.replace(url, { scroll: false });
        else window.history.replaceState(null, '', url);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [filterSignature, resultPage, onLanding, landing, router]);

  // A changed filter starts again from page one. Skip the first run so a
  // deep link to ?page=3 is honoured.
  const lastSignature = useRef(filterSignature);
  useEffect(() => {
    if (lastSignature.current === filterSignature) return;
    lastSignature.current = filterSignature;
    setResultPage(1);
  }, [filterSignature]);

  const queryFilters = useMemo(
    () => ({ ...toQueryFilters(state), page: resultPage, pageSize: PAGE_SIZE }),
    [state, resultPage],
  );
  const [serverResult] = useState(() => (initialData ? { key: searchKey(queryFilters), ...initialData } : null));
  const { aircraft, loading, total, error, refetch } = useAircraft(queryFilters, serverResult);

  const handleAiSearch = (query) => {
    if (!query.trim()) return;
    commit({ type: 'HYDRATE', payload: searchSeed(parseAiQuery(query), committed) });
    setDraft(null);
    setPreview(null);
    track('search_submit', { source: 'buy_ai', len: query.trim().length });
  };

  useEffect(()=>{
    if(!loading) track('search_completed',{outcome:error?'unavailable':total?'matches':'empty'});
  },[loading,error,total]);
  const activeFilterCount = countActiveTotal(state);
  const resultTotal = total;
  const totalPages = Math.max(1, Math.ceil(resultTotal / PAGE_SIZE));
  const pageRows = aircraft;

  // If the catalogue shrinks underneath a paged search, step back to the
  // last real page instead of showing an empty grid with a non-zero total.
  useEffect(() => {
    if (!loading && !error && resultPage > totalPages) setResultPage(totalPages);
  }, [loading, error, resultPage, totalPages]);

  const pageHref = (p) => {
    const params = new URLSearchParams(onLanding ? '' : filterSignature);
    if (p > 1) params.set('page', String(p));
    const qs = params.toString();
    return `${onLanding ? landing.path : '/buy'}${qs ? `?${qs}` : ''}`;
  };
  // Pagination links are real hrefs (crawlable, open-in-new-tab works); a
  // plain click pages in place.
  const handlePageClick = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const next = Number(event.currentTarget.dataset.page);
    if (!Number.isFinite(next)) return;
    event.preventDefault();
    setResultPage(next);
    resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const pageNumbers = (() => {
    const span = 5;
    let start = Math.max(1, resultPage - Math.floor(span / 2));
    const end = Math.min(totalPages, start + span - 1);
    start = Math.max(1, end - span + 1);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  })();

  const heading = onLanding ? landing.heading : 'Aircraft for sale';
  const subheading = onLanding
    ? landing.intro
    : (catalogueTotal > 0 ? `${catalogueTotal.toLocaleString('en-AU')} active listings` : 'Browse active dealer and private listings');

  return (
    <>
      {onLanding && <Trail items={landing.crumbs} />}
      <div className="fs-container">
        <div className="fs-buy-shell">
          <aside className={`fs-buy-sidebar${sideOpen ? ' open' : ''}`} aria-label="Filters">
            <div className="fs-buy-sidebar-inner">
              <FilterColumn state={state} dispatch={dispatch} total={resultTotal} user={user} />
            </div>
          </aside>

          <div className="fs-buy-main">
            <header className="fs-buy-head">
              <h1>{heading}</h1>
              <p>{subheading}</p>
            </header>

            <div className="fs-buy-main-search">
              <div className="fs-buy-search-input-wrap">
                <button type="button" className="fs-buy-search-icon" aria-label="Run smart search"
                  title="Run smart search" onClick={() => handleAiSearch(aiQuery)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 4V2" /><path d="M15 16v-2" /><path d="M8 9h2" /><path d="M20 9h2" /><path d="M17.8 11.8 19 13" /><path d="M15 9h.01" /><path d="M17.8 6.2 19 5" /><path d="M3 21l9-9" /><path d="M12.2 6.2 11 5" />
                  </svg>
                </button>
                <input
                  className="fs-search-inline-input"
                  placeholder={rotatingPlaceholder || 'Search make, model or aircraft'}
                  value={aiQuery}
                  maxLength={240}
                  onChange={e => setDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleAiSearch(e.target.value); }}
                  aria-label="Search aircraft"
                  enterKeyHint="search"
                />
                {aiQuery ? (
                  <button type="button" onClick={() => {
                    setDraft(null);
                    setPreview(null);
                    commit({ type: 'SET', field: 'search', value: '' });
                  }} className="fs-buy-search-clear" aria-label="Clear search">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                  </button>
                ) : <span className="fs-buy-search-hint">↵ Search</span>}
              </div>
              <button type="button" className="fs-mobile-filter-btn" onClick={() => setSideOpen(!sideOpen)} aria-expanded={sideOpen}>
                {Icons.filter} Filters{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}
              </button>
            </div>

            <ActiveFilterChips state={state} dispatch={dispatch} onClearAll={() => { track('filter_reset', { via: 'chips', count: activeFilterCount }); dispatch({ type: 'RESET' }); }} />

            <div className="fs-buy-main-toolbar" ref={resultsRef}>
              <span className="fs-results-count" aria-live="polite">
                {loading ? <span className="fs-results-searching">Searching…</span> : (
                  <>
                    <strong>{resultTotal.toLocaleString('en-AU')}</strong>
                    <span>aircraft</span>
                    {aiQuery && <em>for “{aiQuery}”</em>}
                  </>
                )}
              </span>
              {resultTotal > 0 && (
                <div className="fs-results-sort">
                  <label className="fs-results-sort-label" htmlFor="aircraft-sort">Sort by</label>
                  <select id="aircraft-sort" className="fs-sort-select" value={state.sortBy} onChange={e => { dispatch({ type: 'SET', field: 'sortBy', value: e.target.value }); track('sort_change', { sort: e.target.value }); }}>
                    <option value="newest">Newest first</option>
                    <option value="price-asc">Price: low to high</option>
                    <option value="price-desc">Price: high to low</option>
                    <option value="hours-low">Hours: low to high</option>
                  </select>
                </div>
              )}
            </div>

            {error ? (
              <div role="alert" className="fs-inline-error">
                <strong>Search is temporarily unavailable</strong>
                <span>Please retry in a moment. Your filters are preserved.</span>
                <button type="button" className="fs-btn fs-btn-secondary" onClick={refetch}>Retry search</button>
              </div>
            ) : loading ? (
              <div className="fs-grid">{[1,2,3,4,5,6].map(i => <CardSkeleton key={i} />)}</div>
            ) : resultTotal === 0 ? (
              <EmptyState
                title={activeFilterCount ? 'No aircraft match your filters' : 'The next listing could be yours'}
                description={activeFilterCount ? 'Try widening your price range, removing a feature, or clearing filters.' : 'New inventory will appear here as sellers publish their aircraft. Explore the dealer directory or list your own aircraft.'}
                searchQuery={aiQuery}
                activeFilters={activeFilterCount}
                onClearFilters={() => { dispatch({ type: 'RESET' }); }}
                onBrowseAll={() => { dispatch({ type: 'RESET' }); }}
              />
            ) : (
              <>
                <div className="fs-grid">
                  {pageRows.map((l, i) => (
                    <ListingCard key={l.id} listing={l} onSave={onSave} saved={savedIds.has(l.id)} priority={i < 3} onQuickLook={(listing) => { track('quicklook_open', { id: listing.id }); setQuickLook(listing); }} />
                  ))}
                </div>
                {totalPages > 1 && (
                  <nav aria-label="Aircraft results pages" className="fs-pagination">
                    <span className="fs-pagination-status">Page {resultPage} of {totalPages}</span>
                    <div className="fs-pagination-controls">
                      {resultPage > 1
                        ? <a className="fs-pagination-step" href={pageHref(resultPage - 1)} data-page={resultPage - 1} onClick={handlePageClick} rel="prev" aria-label="Previous page">{Icons.chevronLeft}</a>
                        : <span className="fs-pagination-step is-disabled" aria-hidden="true">{Icons.chevronLeft}</span>}
                      {pageNumbers.map(p => (
                        <a key={p} className={`fs-pagination-page${p === resultPage ? ' is-current' : ''}`} href={pageHref(p)} data-page={p} onClick={handlePageClick} aria-label={`Page ${p}`} aria-current={p === resultPage ? 'page' : undefined}>{p}</a>
                      ))}
                      {resultPage < totalPages
                        ? <a className="fs-pagination-step" href={pageHref(resultPage + 1)} data-page={resultPage + 1} onClick={handlePageClick} rel="next" aria-label="Next page">{Icons.chevronRight}</a>
                        : <span className="fs-pagination-step is-disabled" aria-hidden="true">{Icons.chevronRight}</span>}
                    </div>
                  </nav>
                )}
              </>
            )}

            {onLanding && landing?.related?.length > 0 && (
              <nav className="fs-related-searches" aria-label="Related searches">
                <h2>Related searches</h2>
                <ul>
                  {landing.related.map((item) => (
                    <li key={item.href}><Link href={item.href}>{item.label}</Link></li>
                  ))}
                </ul>
              </nav>
            )}
          </div>
        </div>
      </div>

      <MobileFilterSheet open={sideOpen} onClose={() => setSideOpen(false)} state={state} dispatch={dispatch} total={resultTotal} user={user} />
      {quickLook && <QuickLookModal listing={quickLook} onSave={onSave} saved={savedIds.has(quickLook.id)} onClose={() => setQuickLook(null)} onViewFull={() => { openListing(quickLook); setQuickLook(null); }} onEnquire={() => { setEnquireFor(quickLook); setQuickLook(null); }} />}
      {enquireFor && <EnquiryModal listing={enquireFor} onClose={() => setEnquireFor(null)} user={user} />}
    </>
  );
};

export default BuyPage;
