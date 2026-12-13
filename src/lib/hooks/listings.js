import {authedPostJson} from '../authedFetch';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../supabase';

// User's own aircraft listings + the mutation surfaces (create, update,
// upload image). The database decides which status changes a seller may make
// (see SELLER_STATUS_ACTIONS in lib/statuses.js and the block_seller_status_flip
// trigger); publishing and featuring go through /api/admin/listings.

export function useMyListings(userId) {
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchListings = useCallback(async () => {
    if (!userId) { setListings([]); setLoading(false); return; }
    try {
      const { data } = await supabase
        .from('aircraft')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      setListings(data || []);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { fetchListings(); }, [fetchListings]);

  // Mutations throw on failure so callers can toast the message. Previously
  // we swallowed errors silently — user clicked "Delete", nothing happened,
  // no feedback. Throwing lets the call site decide on UX (toast, modal, etc.)
  // and keeps the hook itself stateless about presentation.
  const deleteListing = async (id) => {
    const { error } = await supabase.from('aircraft').delete().eq('id', id).eq('user_id', userId);
    if (error) throw error;
    setListings(prev => prev.filter(l => l.id !== id));
  };

  const updateListingStatus = async (id, status) => {
    if(status==='renew'){
      const {json}=await authedPostJson('/api/listings/renew',{id});
      if(!json?.ok) throw new Error('Renewal unavailable. Refresh your inventory and try again.');
      fetchListings();
      return json.listing;
    }
    const { data, error } = await supabase
      .from('aircraft')
      .update({ status })
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;
    setListings(prev => prev.map(l => l.id === id ? data : l));
    return data;
  };

  return { listings, loading, refetch: fetchListings, deleteListing, updateListingStatus };
}

export async function createListing(listingData, userId) {
  // Moderation fields are set by the database (see the aircraft insert guard
  // in supabase/migrations); never send them from the browser.
  const { featured: _f, status: _s, dealer_id: _d, view_count: _v, rejection_reason: _r, ...content } = listingData;
  const { data, error } = await supabase
    .from('aircraft')
    .insert({
      ...content,
      user_id: userId,
      status: 'pending',
      images: listingData.images || []
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// P0.1 — sellers need to be able to edit a listing after creation. Status
// changes don't count; this updates content (title, price, description,
// photos, specs). Caller's user_id MUST match the row's user_id (or be
// admin) — RLS enforces.
export async function updateListing(id, patch) {
  const { data, error } = await supabase
    .from('aircraft')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function uploadImage(file, listingId) {
  const ext = file.name.split('.').pop();
  const path = `${listingId}/${crypto.randomUUID()}.${ext}`;

  const { data, error } = await supabase.storage
    .from('aircraft-images')
    .upload(path, file, { cacheControl: '3600', upsert: false });

  if (error) throw error;

  const { data: { publicUrl } } = supabase.storage
    .from('aircraft-images')
    .getPublicUrl(data.path);

  return publicUrl;
}

// Keep an id across retries, even if the first response is lost after commit.
export async function submitAircraft(content, userId, photos, attempt, progress) {
  attempt.id ||= crypto.randomUUID();
  const specs = { ...content.specs, photos_pending: photos.length > 0 };
  const payload = { ...content, id: attempt.id, specs };
  if (!attempt.created) {
    progress('Saving listing…');
    try {
      let row;
      try {
        row = await createListing(payload, userId);
      } catch (err) {
        // The bundled catalogue can contain models absent from aircraft_models.
        if (err.code !== '23503' || !content.model_slug) throw err;
        row = await createListing({ ...payload, model_slug: null }, userId);
      }
      attempt.id = row.id;
      attempt.modelSlug = row.model_slug;
    } catch (err) {
      if (err.code !== '23505') throw err;
      const { data } = await supabase.from('aircraft').select('id,model_slug,specs')
        .eq('id', attempt.id).eq('user_id', userId).eq('status','pending').maybeSingle();
      if (!data) throw err;
      if (!data.specs?.photos_pending) return;
      attempt.modelSlug = data.model_slug;
    }
    attempt.created = true;
    if (!photos.length) return;
  }
  const images = [];
  for (const photo of photos) {
    progress('Uploading photo ' + (images.length + 1) + ' of ' + photos.length);
    photo.uploaded ||= await uploadImage(photo.file, attempt.id);
    images.push(photo.uploaded);
  }
  progress('Submitting for review…');
  await updateListing(attempt.id, {
    ...content, model_slug: attempt.modelSlug || null, images,
    specs: { ...specs, photos_pending: false },
  });
}
