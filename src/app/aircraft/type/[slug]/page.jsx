import '../../../buy/compact.css';
import LandingRoute, { landingMetadata } from '@/components/LandingRoute';
import { typeLanding } from '@/lib/landing';

export async function generateMetadata({ params, searchParams }) {
  const { slug } = await params;
  return landingMetadata(typeLanding(slug), searchParams);
}

export default async function Page({ params, searchParams }) {
  const { slug } = await params;
  return <LandingRoute landing={typeLanding(slug)} searchParams={searchParams} />;
}
