import { scheduled } from '../../../../lib/cron';
import { accepted, deliverBatch } from '../../../../lib/delivery';
import { sendEmail } from '../../../../lib/email';
import { deliveryRpc, mailEnabled, recipient } from '../../../../lib/launchDelivery';
import { applyAircraftFilters } from '../../../../lib/aircraftQuery';
import { filtersToSearchParams, initialFilters, toQueryFilters } from '../../../../lib/filterReducer';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = scheduled(async (db, now, stats) => {
  if (!mailEnabled('SAVED_SEARCH_EMAILS_ENABLED')) return { disabled: true };
  const cutoff = now.toISOString();
  const rows = await deliveryRpc(db, 'fs_optional_email_batch', { programme: 'saved_search' });
  await deliverBatch(rows, async row => {
    if (Date.now() - now.getTime() >= 30000) return;
    const since = row.last_sent_at || new Date(now.getTime() - 7 * 86400000).toISOString();
    const state = { ...initialFilters, ...row.filters };
    const { count, error } = await applyAircraftFilters(db.from('aircraft').select('id', { head: true, count: 'exact' })
      .gt('expires_at', cutoff).gte('created_at', since).lt('created_at', cutoff), toQueryFilters(state));
    if (error || !Number.isSafeInteger(count) || count < 0) throw new Error('Digest count unavailable');
    const record = patch => db.from('saved_searches').update(patch)
      .eq('id', row.id).eq('user_id', row.user_id).eq('frequency', row.frequency).select('id').single();
    if (!count) {
      const { error } = await record({ last_checked_at: cutoff });
      if (error) throw error;
      return;
    }
    const to = await recipient(db, row.user_id, 'saved_search');
    if (!to) return;
    const result = await sendEmail({
      to, template: 'search.digest', deliveryKey: 'digest-' + row.id + '-' + cutoff.slice(0, 10),
      vars: { searchName: row.name, matchCount: count, queryString: filtersToSearchParams(state).toString() },
    });
    return accepted(result, () => record({ last_sent_at: cutoff, last_checked_at: cutoff }));
  }, stats, 2);
  return { limitReached: rows.length === 32 || Date.now() - now.getTime() >= 30000 };
});
