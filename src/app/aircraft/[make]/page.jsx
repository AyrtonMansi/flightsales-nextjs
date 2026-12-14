import '../../buy/compact.css';
import LandingRoute, { landingMetadata } from '@/components/LandingRoute';
import { makeLanding } from '@/lib/landing';

export async function generateMetadata({ params, searchParams }) {
  const { make } = await params;
  return landingMetadata(makeLanding(make), searchParams);
}

export default async function Page({ params, searchParams }) {
  const { make } = await params;
  return <LandingRoute landing={makeLanding(make)} searchParams={searchParams} />;
}
