import NewsPage from '@/components/pages/NewsPage';
import { fetchNews } from '@/lib/server/listings';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Aviation news',
  description: 'News and buying guides from the Australian aircraft market.',
  alternates: { canonical: '/news' },
  openGraph: {
    title: 'Aviation news | FlightSales',
    description: 'News and buying guides from the Australian aircraft market.',
    url: '/news',
  },
};

export default async function Page() {
  return <NewsPage initialArticles={await fetchNews(50)} />;
}
