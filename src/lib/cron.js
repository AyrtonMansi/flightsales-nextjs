import { NextResponse } from 'next/server';
import { adminClient } from './requireAdmin';
import { deliverBatch } from './delivery';
import { pages } from './pages';

export function scheduled(run){
  return async function GET(req){
    // Next can route HEAD probes to a GET handler. Never let a monitoring
    // request archive inventory, claim work or trigger a delivery.
    if(req.method==='HEAD') return new Response(null,{status:405,headers:{Allow:'GET'}});
    const secret=process.env.CRON_SECRET;
    if(!secret || req.headers.get('authorization')!=='Bearer '+secret)
      return NextResponse.json({ok:false,error:'unauthorized'},{status:401});
    const db=adminClient();
    if(!db) return NextResponse.json({ok:false,error:'no_db'},{status:503});
    const stats={walked:0,sent:0,failed:0};
    try {
      const extra=await run(db,new Date(),stats);
      return NextResponse.json({ok:!stats.failed,...stats,...extra},{status:stats.failed?503:200});
    } catch {
      return NextResponse.json({ok:false,...stats,error:'batch_incomplete'},{status:503});
    }
  };
}

export async function sendToOwners(db,build,stats,send){
  for await(const rows of pages(build,100)){
    const ids=[...new Set(rows.map(r=>r.user_id).filter(Boolean))];
    if(!ids.length) continue;
    const {data,error}=await db.from('profiles').select('id,email').in('id',ids).is('suspended_at',null);
    if(error) throw error;
    const emails=new Map(data.map(p=>[p.id,p.email]));
    await deliverBatch(rows,row=>emails.get(row.user_id)?send(row,emails.get(row.user_id)):undefined,stats);
  }
}
