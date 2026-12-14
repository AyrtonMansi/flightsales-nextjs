'use client';
import { isActiveAircraft } from '../lib/aircraftQuery';
import { useRef, useState } from 'react';
import { processImage } from '../lib/imageProcessing';
import { updateListing, uploadImage } from '../lib/hooks';
import { showToast } from '../lib/toast';
import { useDialog } from '../lib/useDialog';

const FIELDS = [
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'price', label: 'Price (AUD)', type: 'number' },
  { key: 'description', label: 'Description', type: 'textarea' },
  { key: 'ttaf', label: 'Total time (hrs)', type: 'number' },
  { key: 'eng_hours', label: 'Engine hours', type: 'number' },
  { key: 'city', label: 'City', type: 'text' },
];

export default function ListingEditModal({ listing, onClose, onSaved }) {
  const dialogRef = useRef(null);
  const uploaded = useRef([]);
  const [progress, setProgress] = useState('');
  const saving = !!progress;
  useDialog({ open: !!listing, onClose: saving ? undefined : onClose, containerRef: dialogRef });

  const [form, setForm] = useState(() => {
    const base = {};
    for (const f of FIELDS) base[f.key] = listing?.[f.key] ?? '';
    return base;
  });
  const [photos, setPhotos] = useState([]);
  const [replace, setReplace] = useState(false);
  const [resubmit, setResubmit] = useState(false);
  const [error, setError] = useState(null);
  const rejected = listing?.status === 'rejected';
  const incomplete = !!listing?.specs?.photos_pending;
  const existing = listing?.images || [];

  const set = (key, v) => setForm(f => ({ ...f, [key]: v }));

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setProgress('Saving…');
    setError(null);
    let failure = 'Could not save the listing. Check your connection and try again.';
    try {
      const patch = {};
      for (const f of FIELDS) {
        const v = form[f.key];
        patch[f.key] = f.type === 'number' && v !== '' ? Number(v) : (v || null);
      }
      // Only link a complete set. A retry with the same selection can resume
      // from the first failed upload, including after a failed database write.
      for (let i = uploaded.current.length; i < photos.length; i++) {
        setProgress(`Uploading photo ${i + 1} of ${photos.length}…`);
        failure = `Could not prepare photo ${i + 1}. Choose a JPG, PNG, WebP or HEIC file.`;
        const file = await processImage(photos[i]);
        failure = `Photo ${i + 1} did not upload. Your listing is unchanged. Try saving again to resume.`;
        uploaded.current.push(await uploadImage(file, listing.id));
      }
      if (photos.length) {
        patch.images = [...(replace ? [] : existing), ...uploaded.current];
        if (incomplete) patch.specs = { ...listing.specs, photos_pending: false };
      }
      if (rejected && resubmit) patch.status = 'pending';
      setProgress('Saving…');
      failure = 'Could not confirm the save. Check your connection and try again.';
      await updateListing(listing.id, patch, listing);
      showToast(resubmit ? 'Listing resubmitted for review' : 'Listing updated');
      onSaved?.();
      onClose?.();
    } catch (err) {
      setError(err.code === 'PGRST116'
        ? 'This listing has changed. Refresh your inventory before editing it again.'
        : failure);
    } finally {
      setProgress('');
    }
  };

  if (!listing) return null;

  return (
    <div
      className="fs-confirm-overlay"
      onClick={(e) => { if (!saving && e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="listing-edit-title"
        className="fs-confirm-card"
        style={{ maxWidth: 560, maxHeight: '90vh', overflowY: 'auto' }}
      >
        <h3 id="listing-edit-title" className="fs-confirm-title">Edit listing</h3>
        <p className="fs-confirm-message" style={{ overflowWrap: 'anywhere' }}>
          {rejected ? <>
            {listing.rejection_reason && <><strong>Reviewer feedback</strong><br />{listing.rejection_reason}<br /></>}
            Save your changes or send them back for review. Your aircraft stays offline until approved.
          </> : incomplete ? 'Finish uploading your photos to send this listing for review.'
            : isActiveAircraft(listing) ? 'Changes to this listing will be visible immediately.'
            : 'Saving changes keeps the current listing status.'}
        </p>

        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {(incomplete || rejected) && <>
            <label>
              <span className="fs-form-label">{incomplete ? 'Choose photos to finish submission' : 'Add photos (optional)'}</span>
              <input type="file" accept="image/*,.heic,.heif" required={incomplete} multiple disabled={saving}
                style={{ width: '100%', marginTop: 6 }} onChange={e => {
                  uploaded.current = [];
                  setPhotos([...e.target.files]);
                  setReplace(false);
                  setError(null);
                }} />
            </label>
            {photos.length > 0 && existing.length > 0 && <label>
              <input type="checkbox" checked={replace} disabled={saving} onChange={e => setReplace(e.target.checked)} />
              {' '}Replace all existing photos with the selected files
            </label>}
          </>}
          {FIELDS.map(f => (
            <label key={f.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="fs-form-label">{f.label}</span>
              {f.type === 'textarea' ? (
                <textarea
                  className="fs-form-input"
                  rows={4}
                  disabled={saving}
                  value={form[f.key]}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              ) : (
                <input
                  className="fs-form-input"
                  type={f.type}
                  disabled={saving}
                  min={f.type === 'number' ? 0 : undefined}
                  step={['ttaf','eng_hours'].includes(f.key) ? 'any' : undefined}
                  required={['title','price','ttaf','city'].includes(f.key)}
                  value={form[f.key]}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              )}
            </label>
          ))}

          {rejected && <label>
            <input type="checkbox" checked={resubmit} disabled={saving} onChange={e => setResubmit(e.target.checked)} />
            {' '}Resubmit for review when I save
          </label>}

          {error && <p role="alert" style={{ color: '#dc2626', fontSize: 13, margin: 0 }}>{error}</p>}
          {progress && <span role="status">{progress}</span>}

          <div className="fs-confirm-actions">
            <button type="button" className="fs-confirm-btn fs-confirm-btn-secondary" disabled={saving} onClick={onClose}>Cancel</button>
            <button type="submit" className="fs-confirm-btn fs-confirm-btn-primary" disabled={saving}>
              {saving ? 'Saving…' : resubmit ? 'Save & resubmit' : 'Save changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
