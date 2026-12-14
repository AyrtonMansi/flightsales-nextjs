// Keep the queue and the pre-migration handler in step with
// fs_moderate_listing. The database checks the transition again under lock.
export function canModerateListing(status, action) {
  if (!['pending', 'active', 'rejected', 'sold', 'archived'].includes(status)) return false;
  switch (action) {
    case 'approve':
    case 'reject': return status === 'pending';
    case 'unpublish':
    case 'sold':
    case 'feature': return status === 'active';
    case 'restore': return status === 'archived' || status === 'sold';
    case 'archive': return status !== 'archived';
    case 'unfeature': return true;
    default: return false;
  }
}

// A single ineligible or now-hidden item invalidates the whole selection.
// Never silently apply only a subset of the confirmed decision.
export function bulkReviewIds(rows, selected, action) {
  if (!selected.size || !['approve', 'archive'].includes(action)) return [];
  const visible = rows.filter(row => selected.has(row.id));
  if (visible.length !== selected.size || !visible.every(row => canModerateListing(row.status, action))) return [];
  return visible.map(row => row.id);
}

const reportId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const reportPageSize = 25;

export async function loadOpenReports(db, reference, page) {
  const id = reference.trim();
  if (id && !reportId.test(id)) return { invalid: true };
  try {
    let query = db.from('listing_reports').select('id,aircraft_id,reason,details,created_at,aircraft(title)', { count: 'exact' })
      .eq('status', 'open');
    if (id) query = query.eq('id', id);
    const start = id ? 0 : page * reportPageSize;
    const { data, count, error } = await query.order('created_at').order('id').range(start, start + reportPageSize - 1);
    if (error || !Array.isArray(data) || !Number.isSafeInteger(count)) return { error: true };
    return { data, more: start + data.length < count };
  } catch {
    return { error: true };
  }
}

export async function reviewReport(post, id, status) {
  const { res, json } = await post('/api/admin/reports', { id, status });
  if (!res.ok || json?.ok !== true) throw new Error('Report review unconfirmed');
}
