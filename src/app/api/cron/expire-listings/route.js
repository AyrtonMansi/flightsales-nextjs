import { scheduled } from '../../../../lib/cron';
import { accepted, deliverBatch } from '../../../../lib/delivery';
import { sendEmail } from '../../../../lib/email';
import { deliveryRpc, mailEnabled, recipient } from '../../../../lib/launchDelivery';

export const runtime = 'nodejs';
export const maxDuration = 60;

function date(value) {
  return new Date(value).toLocaleString('en-AU', {
    timeZone: 'Australia/Brisbane', dateStyle: 'medium', timeStyle: 'short',
  }) + ' AEST';
}

export const GET = scheduled(async (db, now, stats) => {
  if (process.env.VERCEL_ENV !== 'production' || await deliveryRpc(db, 'fs_market_open') !== true) {
    return { disabled: true };
  }
  const cutoff = now.toISOString();
  let archived = 0;
  for (let batch = 0; batch < 4; batch++) {
    const count = await deliveryRpc(db, 'fs_expire_batch', { cutoff });
    if (!Number.isSafeInteger(count) || count < 0 || count > 250) throw new Error('Expiry batch failed');
    archived += count;
    if (count < 250) break;
  }
  // Archive even while mail is disabled. The database keeps expiry notices.
  if (!mailEnabled('LISTING_EMAILS_ENABLED')) return { archived, mailDisabled: true };
  const rows = await deliveryRpc(db, 'fs_listing_email_batch');
  let remindersSent = 0;
  await deliverBatch(rows, async row => {
    if (Date.now() - now.getTime() >= 30000) return;
    const expired = !!row.expired_at;
    const remove = () => db.from('expiry_notices').delete().eq('id', row.id);
    const to = await recipient(db, row.user_id, 'listing');
    if (!to || (expired && (row.status !== 'archived' || row.expires_at !== row.expired_at))) {
      if (expired) {
        const { error } = await remove();
        if (error) throw error;
      }
      return;
    }
    const result = await sendEmail({
      to, template: expired ? 'listing.expired' : 'listing.renewal',
      deliveryKey: expired ? 'expired-' + row.id : 'renew-' + row.id + '-' + Date.parse(row.expires_at),
      vars: { aircraftTitle: row.title, date: date(row.expires_at) },
    });
    if (expired) return accepted(result, remove);
    const saved = await accepted(result, () => db.from('aircraft').update({ renewal_reminder_sent_at: cutoff })
      .eq('id', row.id).eq('status', 'active').eq('expires_at', row.expires_at).select('id').single());
    if (saved) remindersSent++;
    return saved;
  }, stats, 2);
  return {
    archived, remindersSent,
    limitReached: archived === 1000 || rows.filter(row => row.expired_at).length === 16 ||
      rows.filter(row => !row.expired_at).length === 16 || Date.now() - now.getTime() >= 30000,
  };
});
