'use client';
import { useState } from 'react';
import { useAdminEnquiries } from '../../../lib/hooks';
import { showToast } from '../../../lib/toast';
import { LEAD_STATUSES } from '../../../lib/statuses';
import AdminTableToolbar, { SortHeader, Pager } from '../AdminTableToolbar';
import StatusBadge from '../StatusBadge';

// Wave 1.1 fix — the previous tab had filter buttons that updated state but
// never actually filtered the table. Here the filter is part of the visible
// table-state pipeline.
const CONTACT_STATUSES = ['new', 'read', 'assigned', 'replied', 'spam', 'archived'];
const ALL_STATUSES = [...new Set([...CONTACT_STATUSES, ...LEAD_STATUSES])];
const TYPE_LABELS = { contact: 'Contact', finance: 'Finance', insurance: 'Insurance', valuation: 'Valuation' };

export default function LeadsTab() {
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const { t, loading, updateStatus } = useAdminEnquiries('leads',statusFilter,typeFilter);

  const typeCounts=t.counts;

  const handleStatus = async (id, status) => {
    try { await updateStatus(id, status); showToast(`Marked ${status}`); }
    catch (err) { showToast('Failed'); }
  };

  return (
    <>
      <AdminTableToolbar
        search={t.search} onSearch={t.setSearch}
        placeholder="Search by reference, name, email or message…"
        statusOptions={[
          { value: 'all', label: 'All', count: typeCounts.all },
          { value: 'contact', label: 'Contact', count: typeCounts.contact },
          { value: 'finance', label: 'Finance', count: typeCounts.finance },
          { value: 'insurance', label: 'Insurance', count: typeCounts.insurance },
          { value: 'valuation', label: 'Valuation', count: typeCounts.valuation },
        ]}
        statusValue={typeFilter}
        onStatusChange={value => { setTypeFilter(value); setStatusFilter('all'); }}
        filteredCount={t.filteredCount} totalCount={t.counts.total}
        right={
          <select
            className="fs-admin-select"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            {(typeFilter === 'all' ? ALL_STATUSES : typeFilter === 'contact' ? CONTACT_STATUSES : LEAD_STATUSES).map(s => (
              <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>
            ))}
          </select>
        }
      />

      {t.error ? <button onClick={t.refetch}>Data unavailable. Retry</button> : loading ? (
        <div className="fs-admin-loading">Loading leads…</div>
      ) : t.filteredCount === 0 ? (
        <div className="fs-admin-empty"><h3>No requests match</h3></div>
      ) : (
        <div className="fs-admin-tablewrap">
          <table className="fs-admin-table">
            <thead>
              <tr>
                <SortHeader field="type" sort={t.sort} onSortChange={t.setSort}>Type</SortHeader>
                <SortHeader field="name" sort={t.sort} onSortChange={t.setSort}>Contact</SortHeader>
                <th>Message and reference</th>
                <SortHeader field="status" sort={t.sort} onSortChange={t.setSort}>Status</SortHeader>
                <SortHeader field="created_at" sort={t.sort} onSortChange={t.setSort}>Received</SortHeader>
                <th style={{ textAlign: 'right' }}>Quick action</th>
              </tr>
            </thead>
            <tbody>
              {t.pageRows.map(l => (
                <tr key={l.id}>
                  <td className="fs-admin-cell-strong">{TYPE_LABELS[l.type] || l.type}</td>
                  <td>
                    <p>{l.name}</p>
                    <p className="fs-admin-cell-muted">{l.email}</p>
                    {l.phone && <p className="fs-admin-cell-muted">{l.phone}</p>}
                  </td>
                  <td style={{ minWidth: 230, maxWidth: 420, overflowWrap: 'anywhere' }}>
                    {l.aircraft?.title && <p>{l.aircraft.title}</p>}
                    <p className="fs-admin-cell-muted">{l.id}</p>
                    <details>
                      <summary style={{ cursor: 'pointer' }}>Read message</summary>
                      <p style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{l.message}</p>
                    </details>
                  </td>
                  <td><StatusBadge kind="lead" status={l.status || 'new'} /></td>
                  <td className="fs-admin-cell-muted">
                    {l.created_at ? new Date(l.created_at).toLocaleString('en-AU') : '—'}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <select
                      className="fs-admin-select fs-admin-select-sm"
                      value={l.status || 'new'}
                      onChange={(e) => handleStatus(l.id, e.target.value)}
                      aria-label={`Update status for ${l.name}`}
                    >
                      {(l.type === 'contact' ? CONTACT_STATUSES : LEAD_STATUSES).map(s => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={t.page} totalPages={t.totalPages} onChange={t.setPage} />
        </div>
      )}
    </>
  );
}
