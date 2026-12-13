import { NextResponse } from 'next/server';
import {getBearerUserId} from '../../../../lib/serverAuth';
import {adminClient} from '../../../../lib/requireAdmin';

export async function POST(req) {
  const owner=await getBearerUserId(req);
  if (!owner) return NextResponse.json({ok:false},{status:401});
  const db=adminClient();
  const {id}=await req.json().catch(()=>null)||{};
  if(!db || !id) return NextResponse.json({ok:false},{status:400});
  const {data,error}=await db.rpc('fs_renew_listing',{owner_id:owner,item:id}).single();
  return error?NextResponse.json({ok:false},{status:409}):NextResponse.json({ok:true,listing:data});
}
