import { scheduled } from '../../../../lib/cron';
import { runLaunchDelivery } from '../../../../lib/launchDelivery';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const GET = scheduled(runLaunchDelivery);

// Next otherwise invokes GET for HEAD probes.
export function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: 'GET' } });
}
