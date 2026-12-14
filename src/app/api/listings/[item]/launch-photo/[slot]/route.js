import { createHash } from 'node:crypto';
import { adminClient, requireAdmin } from '@/lib/requireAdmin';
import { getBearerUser } from '@/lib/serverAuth';
import { publicMarketOpen } from '@/lib/release';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'",
};
const absent = () => new Response(null, { status: 404, headers });

// The reviewer path requires the same MFA session as a moderation action.
// A dashboard request is scoped to the verified seller, even for a public listing.
async function access(request) {
  if (new URL(request.url).searchParams.get('review') === '1') {
    const admin = await requireAdmin(request);
    return admin?.user.email_confirmed_at ? { db: admin.adminC } : null;
  }
  const user = await getBearerUser(request);
  if (!user?.id || !user.email_confirmed_at || user.is_anonymous) return null;
  const db = adminClient();
  if (!db) return null;
  const { data: profile } = await db.from('profiles').select('role,suspended_at').eq('id', user.id).maybeSingle();
  if (!['private', 'dealer'].includes(profile?.role) || profile.suspended_at) return null;
  return { db, owner: user.id };
}

export async function GET(request, { params }) {
  try {
    const { item, slot } = await params;
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(item) || !/^[0-7]$/.test(slot)) return absent();
    const auth = await access(request);
    if (!auth || !(await publicMarketOpen())) return absent();

    const { db, owner } = auth;
    let query = db.from('aircraft').select('user_id,images').eq('id', item);
    if (owner) query = query.eq('user_id', owner);
    const { data: listing } = await query.maybeSingle();
    if (!listing?.user_id || !listing.images?.includes(`/api/launch-photo/${item}/${slot}`)) return absent();

    const { data: row } = await db.from('launch_reservations').select('details,photo_count')
      .eq('id', item).eq('user_id', listing.user_id).eq('stage', 'transferred')
      .eq('review_state', 'approved').eq('authentic', true).eq('is_test', false).maybeSingle();
    if (!row || Number(slot) >= row.photo_count) return absent();
    const { data: photo } = await db.storage.from('launch-photos').download(`${listing.user_id}/${item}/${slot}`);
    if (!photo || photo.type !== 'image/jpeg' || !photo.size || photo.size > 1900000) return absent();
    const bytes = await photo.arrayBuffer();
    if (createHash('sha256').update(new Uint8Array(bytes)).digest('hex') !== row.details.photo_hashes[slot]) return absent();
    return new Response(bytes, { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
  } catch {
    return absent();
  }
}
