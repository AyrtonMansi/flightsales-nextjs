'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useNews } from '../../lib/hooks';
import PageIntro from '../PageIntro';
import SupportPanel from '../SupportPanel';
export default function NewsPage() {
  const { articles, loading, error } = useNews(100);
  const [category, setCategory] = useState('All');
  const categories = ['All', ...new Set(articles.map((a) => a.category).filter(Boolean))];
  const filtered = category === 'All' ? articles : articles.filter((a) => a.category === category);
  return (
    <>
      <PageIntro
        eyebrow="FlightSales journal"
        title="Aviation, in perspective."
        description="Stories, industry updates and news from across the aviation community."
      />
      <section className="fs-section">
        <div className="fs-container">
          <div className="fs-news-toolbar">
            <div className="fs-category-tabs" aria-label="Filter articles">
              {categories.map((c) => (
                <button
                  key={c}
                  className={`fs-cat-pill${category === c ? ' active' : ''}`}
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                >
                  {c}
                </button>
              ))}
            </div>
            <span aria-live="polite">
              {loading ? 'Loading articles…' : `${filtered.length} articles`}
            </span>
          </div>
          {error ? (
            <div className="fs-empty-panel" role="alert">
              <h2>News is temporarily unavailable</h2>
              <p>Please try again shortly.</p>
              <button className="fs-btn fs-btn-secondary" onClick={() => window.location.reload()}>
                Try again
              </button>
            </div>
          ) : loading ? (
            <div className="fs-news-grid" role="status" aria-label="Loading articles">
              {[1, 2, 3].map((i) => (
                <div key={i} className="fs-card-skeleton" />
              ))}
            </div>
          ) : filtered.length ? (
            <div className="fs-news-grid">
              {filtered.map((a) => (
                <article className="fs-journal-card" key={a.id}>
                  <Link href={`/news/${encodeURIComponent(a.slug || a.id)}`}>
                    <div className="fs-journal-art" aria-hidden="true">
                      <span>{a.category || 'Aviation'}</span>
                      <span>↗</span>
                    </div>
                    <div className="fs-journal-copy">
                      <span className="fs-eyebrow">{a.category || 'Aviation'}</span>
                      <h2>{a.title}</h2>
                      <p>{a.excerpt}</p>
                      <div className="fs-news-footer">
                        <time dateTime={a.date}>
                          {a.date &&
                            new Date(`${a.date}T12:00:00`).toLocaleDateString('en-AU', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                            })}
                        </time>
                        <span>{a.read_time || 5} min read →</span>
                      </div>
                    </div>
                  </Link>
                </article>
              ))}
            </div>
          ) : (
            <div className="fs-empty-panel">
              <span className="fs-eyebrow">The journal is taking shape</span>
              <h2>More aviation stories are on the horizon.</h2>
              <p>Explore the marketplace while we prepare our first articles.</p>
              <Link href="/buy" className="fs-btn fs-btn-primary">
                Explore aircraft
              </Link>
            </div>
          )}
          <SupportPanel />
        </div>
      </section>
    </>
  );
}
