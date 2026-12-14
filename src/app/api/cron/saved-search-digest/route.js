import { sendEmail } from '../../../../lib/email';
import { accepted } from '../../../../lib/delivery';
export const runtime='nodejs';
import { scheduled, sendToOwners } from '../../../../lib/cron';
import { applyAircraftFilters } from '../../../../lib/aircraftQuery';
import { filtersToSearchParams, initialFilters, toQueryFilters } from '../../../../lib/filterReducer';

export const GET=scheduled(async(db,now,stats)=>{
  const cutoff=now.toISOString();
  const build=()=>db.from('saved_searches').select('id,user_id,name,filters,frequency,last_sent_at')
    .in('frequency',now.getUTCDay()===1?['daily','weekly']:['daily']);
  await sendToOwners(db,build,stats,async(row,to)=>{
    if(row.last_sent_at?.slice(0,10)===cutoff.slice(0,10)) return;
    const since=row.last_sent_at || new Date(now-7*86400000).toISOString();
    const state={...initialFilters,...row.filters};
    const {count,error}=await applyAircraftFilters(db.from('aircraft').select('id',{head:true,count:'exact'})
      .gte('created_at',since).lt('created_at',cutoff),toQueryFilters(state));
    if(error) throw error;
    if(!count) return;
    const result=await sendEmail({to,template:'search.digest',deliveryKey:'digest-'+row.id+'-'+cutoff.slice(0,10),
      vars:{searchName:row.name,matchCount:count,queryString:filtersToSearchParams(state).toString()}});
    return accepted(result,()=>db.from('saved_searches').update({last_sent_at:cutoff}).eq('id',row.id).select('id').single());
  });
});
