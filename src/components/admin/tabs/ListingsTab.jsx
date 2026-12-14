'use client';
import { useEffect, useState } from 'react';
import { useAdminListings } from '../../../lib/hooks';
import { bulkReviewIds, canModerateListing } from '../../../lib/adminModeration';
import { showToast } from '../../../lib/toast';
import AdminTableToolbar, { SortHeader, Pager } from '../AdminTableToolbar';
import StatusBadge from '../StatusBadge';
import ConfirmDialog from '../ConfirmDialog';
import ListingDetailDrawer from '../ListingDetailDrawer';
const STATUS_OPTIONS = (counts) => [
  { value: 'pending', label: 'Pending', count: counts.pending },
  { value: 'active', label: 'Active', count: counts.active },
  { value: 'rejected', label: 'Sent back', count: counts.rejected },
  { value: 'sold', label: 'Sold', count: counts.sold },
  { value: 'archived', label: 'Archived', count: counts.archived },
  { value: 'all', label: 'All', count: counts.total },
];

export default function ListingsTab() {
  const [statusFilter, setStatusFilter] = useState('pending');
  const {
    t, loading,
    updateStatus, rejectListing, setFeatured, bulkUpdateStatus,
  } = useAdminListings(statusFilter);

  const [openListing, setOpenListing] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [confirm, setConfirm] = useState(null); // { kind, ids, ... }

  const counts=t.counts;

  useEffect(() => {
    setSelected(new Set());
    setConfirm(previous => previous?.kind.startsWith('bulk') ? null : previous);
  }, [t.page, t.sort, t.search, statusFilter, loading]);

  const selectable = t.pageRows.filter(row => canModerateListing(row.status, 'archive'));
  const approvals = bulkReviewIds(t.pageRows, selected, 'approve');
  const archives = bulkReviewIds(t.pageRows, selected, 'archive');
  const allSelected = selectable.length > 0 && selectable.every(r => selected.has(r.id));
  const toggleSelectAll = () => {
    setSelected(new Set(allSelected ? [] : selectable.map(row => row.id)));
  };
  const toggleSelect = (id) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const wrap = (fn, ok) => async (...args) => {
    try { await fn(...args); showToast(ok); return true; }
    catch { showToast('Review could not be confirmed. Check the listing and try again.'); return false; }
  };

  const handleApprove = wrap(async (id) => { await updateStatus(id, 'active');  }, 'Listing approved');
  const handleUnpublish = wrap(async (id) => updateStatus(id, 'pending'), 'Listing unpublished');
  const handleMarkSold = wrap(async (id) => updateStatus(id, 'sold'), 'Marked sold');
  const handleReject = wrap(async (id, reason) => { await rejectListing(id, reason);  }, 'Listing rejected');
  const handleToggleFeatured = wrap(async (id, featured) => setFeatured(id, featured), 'Featured updated');

  const handleBulk = async (newStatus) => {
    const ids = confirm.ids;
    const eligible = newStatus === 'active' ? approvals : archives;
    if (!ids.length || ids.length !== eligible.length || ids.some(id => !eligible.includes(id))) {
      showToast('The queue changed. Select the listings again.');
      setSelected(new Set());
      return;
    }
    const result = await bulkUpdateStatus(ids, newStatus);
    showToast(`${result.succeeded}/${ids.length} updated`);
    setSelected(new Set());
  };

  return (
    <>
      <AdminTableToolbar
        search={t.search} onSearch={t.setSearch}
        placeholder="Search title, make, model, rego…"
        statusOptions={STATUS_OPTIONS(counts)}
        statusValue={statusFilter}
        onStatusChange={setStatusFilter}
        filteredCount={t.filteredCount} totalCount={t.counts.total}
      />

      {selected.size > 0 && (
        <div className="fs-admin-bulkbar">
          <span><strong>{selected.size}</strong> selected</span>
          <div className="fs-admin-bulkbar-actions">
            <button
              type="button"
              className="fs-confirm-btn fs-confirm-btn-primary"
              disabled={!approvals.length}
              title={approvals.length ? undefined : 'Only pending listings can be approved together'}
              onClick={() => setConfirm({ kind: 'bulkApprove', ids: approvals })}
            >Approve all</button>
            <button
              type="button"
              className="fs-confirm-btn fs-confirm-btn-secondary"
              disabled={!archives.length}
              onClick={() => setConfirm({ kind: 'bulkArchive', ids: archives })}
            >Archive all</button>
            <button
              type="button"
              className="fs-confirm-btn fs-confirm-btn-secondary"
              onClick={() => setSelected(new Set())}
            >Clear</button>
          </div>
        </div>
      )}

      {t.error ? <button onClick={t.refetch}>Data unavailable. Retry</button> : loading ? (
        <div className="fs-admin-loading">Loading listings…</div>
      ) : t.filteredCount === 0 ? (
        <div className="fs-admin-empty">
          <h3>No listings match</h3>
          <p>Try a different status or clear the search.</p>
        </div>
      ) : (
        <div className="fs-admin-tablewrap">
          <table className="fs-admin-table">
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    disabled={!selectable.length}
                    onChange={toggleSelectAll}
                    aria-label="Select all on page"
                  />
                </th>
                <SortHeader field="title" sort={t.sort} onSortChange={t.setSort}>Aircraft</SortHeader>
                <SortHeader field="price" sort={t.sort} onSortChange={t.setSort}>Price</SortHeader>
                <SortHeader field="dealer.name" sort={t.sort} onSortChange={t.setSort}>Seller</SortHeader>
                <SortHeader field="status" sort={t.sort} onSortChange={t.setSort}>Status</SortHeader>
                <SortHeader field="created_at" sort={t.sort} onSortChange={t.setSort}>Submitted</SortHeader>
                <th style={{ textAlign: 'right' }}>Review</th>
              </tr>
            </thead>
            <tbody>
              {t.pageRows.map(l => {
                const status = l.status || 'pending';
                return (
                  <tr key={l.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selected.has(l.id)}
                        disabled={!canModerateListing(status, 'archive')}
                        onChange={() => toggleSelect(l.id)}
                        aria-label={`Select ${l.title}`}
                      />
                    </td>
                    <td className="fs-admin-cell-strong">
                      {l.title || `${l.year || ''} ${l.manufacturer || ''} ${l.model || ''}`.trim()}
                      {l.featured && <span className="fs-admin-feat-pill">Featured</span>}
                    </td>
                    <td>${(l.price || 0).toLocaleString()}</td>
                    <td className="fs-admin-cell-muted">
                      {l.dealer?.name || (l.user_id ? 'Private seller' : 'Unknown')}
                    </td>
                    <td><StatusBadge kind="listing" status={status} /></td>
                    <td className="fs-admin-cell-muted">
                      {l.created_at ? new Date(l.created_at).toLocaleDateString() : '—'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="fs-admin-link-btn"
                        onClick={() => setOpenListing(l)}
                      >Review →</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Pager page={t.page} totalPages={t.totalPages} onChange={t.setPage} />
        </div>
      )}

      <ListingDetailDrawer
        listing={openListing}
        onClose={() => setOpenListing(null)}
        onApprove={async () => { if (await handleApprove(openListing.id)) setOpenListing(null); }}
        onUnpublish={() => setConfirm({ kind: 'unpublish', id: openListing.id })}
        onMarkSold={() => setConfirm({ kind: 'sold', id: openListing.id })}
        onReject={async (reason) => { if (await handleReject(openListing.id, reason)) setOpenListing(null); }}
        onToggleFeatured={async (next) => {
          if (await handleToggleFeatured(openListing.id, next)) {
            setOpenListing(current => current?.id === openListing.id ? { ...current, featured: next } : current);
          }
        }}
      />

      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={
          confirm?.kind === 'unpublish' ? 'Unpublish listing?' :
          confirm?.kind === 'sold' ? 'Mark as sold?' :
          confirm?.kind === 'bulkApprove' ? `Approve ${confirm?.ids?.length} listings?` :
          confirm?.kind === 'bulkArchive' ? `Archive ${confirm?.ids?.length} listings?` :
          ''
        }
        message={
          confirm?.kind === 'unpublish' ? 'The listing will no longer appear publicly. The seller can resubmit.' :
          confirm?.kind === 'sold' ? 'Marks the listing as sold; it stays visible with a sold badge.' :
          confirm?.kind === 'bulkApprove' ? 'All selected listings will be set to active.' :
          confirm?.kind === 'bulkArchive' ? 'All selected listings will be archived.' :
          ''
        }
        confirmLabel={
          confirm?.kind === 'unpublish' ? 'Unpublish' :
          confirm?.kind === 'sold' ? 'Mark sold' :
          confirm?.kind?.startsWith('bulk') ? 'Apply' : 'Confirm'
        }
        destructive={confirm?.kind === 'unpublish' || confirm?.kind === 'bulkArchive'}
        onConfirm={async () => {
          if (confirm.kind === 'unpublish') { if (await handleUnpublish(confirm.id)) setOpenListing(null); }
          else if (confirm.kind === 'sold') { if (await handleMarkSold(confirm.id)) setOpenListing(null); }
          else if (confirm.kind === 'bulkApprove') await handleBulk('active');
          else if (confirm.kind === 'bulkArchive') await handleBulk('archived');
        }}
      />
    </>
  );
}
