import { scheduled } from '../../../../lib/cron';
import { runBuyerOpening } from '../../../../lib/buyerOpening';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Deliberately unscheduled. No GET handler, recipient input or send-all action.
export const POST = scheduled(runBuyerOpening);
