// Marketplace imports are private photo drafts until the seller completes
// each one. Only the separate launch reservation flow can secure a receipt.
import { NextResponse, type NextRequest } from 'next/server';
import { importIssues, type PreviewListingRow } from '../../../../lib/csv';
import { rateLimit } from '../../../../lib/ratelimit';
import { authoriseBusiness } from '../dealer';

export const runtime = 'nodejs';

type Input = PreviewListingRow & { _draftId:string; model_slug?: string | null };
const draftId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-)4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const error = (code: string, status: number) => NextResponse.json({ok:false,error:code},{status});
const registration = (row: Input) => row.rego?.trim().toUpperCase().replace(/^VH([A-Z0-9]{3})$/, 'VH-$1') || null;

export async function POST(req: NextRequest) {
  const auth = await authoriseBusiness(req).catch(() => undefined);
  if (auth === undefined) return error('profile_unavailable',503);
  if (!auth?.dealerId) return error('forbidden',403);
  const limit = await rateLimit('bulk-save:'+auth.user.id, { limit:20, windowMs:60*60*1000 });
  if (!limit.ok) return error(limit.unavailable ? 'abuse_protection_unavailable' : 'rate_limited', limit.unavailable ? 503 : 429);

  let body: { listings?: unknown; authority?: unknown; previewDealerId?: unknown };
  try { body = await req.json(); } catch { return error('invalid_json',400); }
  if (body?.authority !== true) return error('authority_required',400);
  // Previously opened clients omit this comparison. Ownership always comes
  // from the authenticated profile, never the CSV or the preview.
  if (body.previewDealerId !== undefined && body.previewDealerId !== auth.dealerId) return error('dealer_changed',409);
  const incoming = Array.isArray(body?.listings) ? body.listings as Input[] : [];
  if (!incoming.length) return error('no_listings',400);
  if (incoming.length > 200) return error('too_many_rows',400);

  // One invalid row blocks the batch. Never show a success receipt if some
  // of the selected aircraft were dropped, or if the DB did not confirm all.
  if (incoming.some(r => typeof r?._draftId !== 'string' || !draftId.test(r._draftId))) return error('invalid_draft',400);
  const expected = new Set(incoming.map(r => r._draftId.toLowerCase()));
  if (expected.size !== incoming.length) return error('invalid_draft',400);
  const marks = new Set<string>();
  const failures = incoming.map((row,index) => {
    const issues = importIssues(row || {});
    if (!issues.length) {
      const mark = registration(row)?.replaceAll('-','');
      if (mark && marks.has(mark)) issues.push('Duplicate registration');
      if (mark) marks.add(mark);
    }
    return {index,issues};
  }).filter(r => r.issues.length);
  if (failures.length) return NextResponse.json({ok:false,error:'invalid_rows',failures},{status:422});

  const slugs = [...new Set(incoming.map(r => r.model_slug).filter(
    (s): s is string => typeof s === 'string' && /^[a-z0-9-]{1,120}$/.test(s)))];
  const known = new Set<string>();
  for (let i = 0; i < slugs.length; i += 40) {
    const { data, error: failed } = await auth.client.from('aircraft_models').select('slug').in('slug', slugs.slice(i,i+40));
    if (failed || !data) return error('catalogue_unavailable',503);
    data.forEach(r => known.add(r.slug));
  }
  const rows = incoming.map(row => {
    const slug = row.model_slug && slugs.includes(row.model_slug) ? row.model_slug : null;
    return {
      id:row._draftId, user_id:auth.user.id, dealer_id:auth.dealerId, status:'pending', images:[],
      title:[row.year,row.manufacturer!.trim(),row.model!.trim()].join(' '),
      manufacturer:row.manufacturer!.trim(), model:row.model!.trim(), year:row.year, price:row.price,
      category:row.category, condition:row.condition, city:row.city!.trim(), state:row.state,
      rego:registration(row), ttaf:row.ttaf, eng_hours:row.eng_hours ?? null, eng_tbo:row.eng_tbo ?? null,
      engine_type:row.engineType?.trim() || null, avionics:row.avionics?.trim() || null,
      description:row.description?.trim() || null, model_slug:slug && known.has(slug) ? slug : null,
      specs:{catalogue_slug:slug, photos_pending:true, bulk_authority:true},
    };
  });
  // The insert trigger reads the seller's current dealer link. Confirm the
  // actual rows, even if the profile changed after our authorisation check.
  const { data, error: failed } = await auth.client.from('aircraft').insert(rows).select('id,user_id,dealer_id,status,specs');
  if (failed?.code === 'FS409') return error('dealer_changed',409);
  if (failed) return failed.code === '23505' ? error('rego_conflict',409) : error('insert_failed',503);
  if (data?.length !== rows.length || data.some(r =>
    typeof r?.id !== 'string' || !expected.delete(r.id.toLowerCase()) ||
    r.user_id !== auth.user.id || r.dealer_id !== auth.dealerId ||
    r.status !== 'pending' || r.specs?.photos_pending !== true
  )) return error('unconfirmed',503);
  return NextResponse.json({ ok:true, inserted:data.length });
}
