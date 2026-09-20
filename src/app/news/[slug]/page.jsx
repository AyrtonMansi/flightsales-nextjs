import { cache } from 'react';
import { createClient } from '@supabase/supabase-js';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import PageShell from '@/components/PageShell';
export const revalidate = 300;
const fetchArticle = cache(async (slug) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  const db = createClient(url, key, { auth: { persistSession: false } });
  const field = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(slug) ? 'id' : 'slug';
  const { data, error } = await db
    .from('news_articles')
    .select('*')
    .eq('published', true)
    .eq(field, slug)
    .maybeSingle();
  if (error) throw new Error('The article could not be loaded. Please try again.');
  return data;
});
export async function generateMetadata({ params }) {
  const { slug } = await params;
  const article = await fetchArticle(slug);
  if (!article) return { title: 'Article not found | FlightSales' };
  return {
    title: `${article.title} | FlightSales`,
    description: article.excerpt,
    alternates: {
      canonical: `https://flightsales.com.au/news/${encodeURIComponent(article.slug || article.id)}`,
    },
    openGraph: { title: article.title, description: article.excerpt, type: 'article' },
  };
}
export default async function ArticlePage({ params }) {
  const { slug } = await params;
  const article = await fetchArticle(slug);
  if (!article) notFound();
  return (
    <PageShell initialPage="article">
      <article className="fs-article">
        <Link href="/news" className="fs-text-link">
          ← All aviation news
        </Link>
        <header>
          <p className="fs-eyebrow">{article.category || 'Aviation'}</p>
          <h1>{article.title}</h1>
          <p className="fs-article-lede">{article.excerpt}</p>
          <div className="fs-article-meta">
            <time dateTime={article.date}>{article.date}</time>
            <span>{article.read_time || 5} min read</span>
          </div>
        </header>
        <div className="fs-article-body">
          {(article.content || article.excerpt || '').split(/\n\s*\n/).map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>
        <footer>
          <Link href="/news" className="fs-btn fs-btn-secondary">
            Explore more stories
          </Link>
          <Link href="/buy" className="fs-text-link">
            Find your next aircraft →
          </Link>
        </footer>
      </article>
    </PageShell>
  );
}
