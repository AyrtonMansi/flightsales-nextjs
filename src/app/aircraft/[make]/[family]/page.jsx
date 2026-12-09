import '../../../buy/compact.css';
import LandingRoute, { landingMetadata } from '@/components/LandingRoute';
import { modelLanding } from '@/lib/landing';

export async function generateMetadata({ params, searchParams }) {
  const { make, family } = await params;
  return landingMetadata(modelLanding(make, family), searchParams);
}

export default async function Page({ params, searchParams }) {
  const { make, family } = await params;
  return <LandingRoute landing={modelLanding(make, family)} searchParams={searchParams} />;
}
