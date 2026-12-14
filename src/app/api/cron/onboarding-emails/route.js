import { scheduled } from '../../../../lib/cron';
import { accepted, deliverBatch } from '../../../../lib/delivery';
import { sendEmail } from '../../../../lib/email';
import { deliveryRpc, mailEnabled, recipient } from '../../../../lib/launchDelivery';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = scheduled(async (db, now, stats) => {
  if (!mailEnabled('ONBOARDING_EMAILS_ENABLED')) return { disabled: true };
  const rows = await deliveryRpc(db, 'fs_optional_email_batch', { programme: 'onboarding' });
  await deliverBatch(rows, async row => {
    if (Date.now() - now.getTime() >= 30000) return;
    if (!['day2', 'day7'].includes(row.step)) throw new Error('Unknown onboarding step');
    const to = await recipient(db, row.user_id, 'onboarding');
    if (!to) return;
    const result = await sendEmail({
      to, template: 'onboarding.' + row.step, deliveryKey: row.step + '-' + row.user_id,
    });
    return accepted(result, () => db.from('profiles').update({ onboarding_step_sent: row.step })
      .eq('id', row.user_id).select('id').single());
  }, stats, 2);
  return { limitReached: rows.length === 32 || Date.now() - now.getTime() >= 30000 };
});
