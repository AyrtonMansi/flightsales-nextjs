import '../../../buy/compact.css';
import LandingRoute, { landingMetadata } from '@/components/LandingRoute';
import { stateLanding } from '@/lib/landing';

export async function generateMetadata({ params, searchParams }) {
  const { state } = await params;
  return landingMetadata(stateLanding(state), searchParams);
}

export default async function Page({ params, searchParams }) {
  const { state } = await params;
  return <LandingRoute landing={stateLanding(state)} searchParams={searchParams} />;
}
