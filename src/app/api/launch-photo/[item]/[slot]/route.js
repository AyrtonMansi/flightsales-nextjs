import { adminClient } from '@/lib/requireAdmin';
import { getPublicClient } from '@/lib/server/supabase';
import { publicMarketOpen } from '@/lib/release';
import { createHash } from 'node:crypto';

export const dynamic='force-dynamic';
export const runtime='nodejs';
const privateHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const absent=()=>new Response(null,{status:404,headers:privateHeaders});

// Never hand out signed storage links. Recheck both the switch and the public
// listing before reading any private object, even after a cached page render.
export async function GET(request,{params}) {
  const {item,slot}=await params;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(item) ||
      !/^[0-7]$/.test(slot) || !(await publicMarketOpen())) return absent();
  try {
    const pub=getPublicClient();
    const service=adminClient();
    if (!pub || !service) return absent();
    const {data:listing}=await pub.from('aircraft').select('user_id,images').eq('id',item)
      .eq('status','active').gt('expires_at',new Date().toISOString()).maybeSingle();
    if (!listing?.user_id || !listing.images?.includes('/api/launch-photo/'+item+'/'+slot)) return absent();
    const {data:row}=await service.from('launch_reservations').select('details,photo_count')
      .eq('id',item).eq('stage','transferred').eq('user_id',listing.user_id)
      .eq('review_state','approved').eq('authentic',true).eq('is_test',false).maybeSingle();
    if (!row || Number(slot)>=row.photo_count) return absent();
    const {data}=await service.storage.from('launch-photos').download(listing.user_id+'/'+item+'/'+slot);
    if (!data || data.type!=='image/jpeg' || data.size>1900000) return absent();
    const bytes=await data.arrayBuffer();
    if (createHash('sha256').update(new Uint8Array(bytes)).digest('hex')!==row.details.photo_hashes[slot]) return absent();
    return new Response(bytes,{headers:{...privateHeaders,'Content-Type':'image/jpeg','Content-Security-Policy':"default-src 'none'"}});
  } catch {return absent();}
}
