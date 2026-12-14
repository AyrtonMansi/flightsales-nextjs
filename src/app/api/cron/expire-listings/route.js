import { sendEmail } from '../../../../lib/email';
import { accepted } from '../../../../lib/delivery';
export const runtime='nodejs';
import { scheduled, sendToOwners } from '../../../../lib/cron';
import { pages } from '../../../../lib/pages';
import { deliverBatch } from '../../../../lib/delivery';

function date(value){
  return new Date(value).toLocaleString('en-AU',{timeZone:'Australia/Brisbane',dateStyle:'medium',timeStyle:'short'})+' AEST';
}
export const GET=scheduled(async(db,now,stats)=>{
  const cutoff=now.toISOString();
  let archived=0;
  for(;;){
    const {data,error}=await db.rpc('fs_expire_batch',{cutoff});
    if(error) throw error;
    archived+=data;
    if(data<250) break;
  }
  const reminders=()=>db.from('aircraft').select('id,user_id,title,expires_at').eq('status','active')
    .gt('expires_at',cutoff).lte('expires_at',new Date(now.getTime()+7*86400000).toISOString()).is('renewal_reminder_sent_at',null);
  await sendToOwners(db,reminders,stats,async(row,to)=>{
    const result=await sendEmail({to,template:'listing.renewal',deliveryKey:'renew-'+row.id+'-'+Date.parse(row.expires_at),
      vars:{aircraftTitle:row.title,date:date(row.expires_at)}});
    return accepted(result,()=>db.from('aircraft').update({renewal_reminder_sent_at:cutoff})
      .eq('id',row.id).eq('status','active').eq('expires_at',row.expires_at).select('id').single());
  });
  const remindersSent=stats.sent;
  const notices=()=>db.from('expiry_notices').select('id,expired_at,aircraft(title,expires_at,status,user_id)');
  for await(const batch of pages(notices,100)){
    const ids=[...new Set(batch.map(n=>n.aircraft?.user_id).filter(Boolean))];
    const {data,error}=ids.length?await db.from('profiles').select('id,email').in('id',ids).is('suspended_at',null):{data:[]};
    if(error) throw error;
    const owners=new Map(data.map(o=>[o.id,o.email]));
    await deliverBatch(batch,async notice=>{
      const row=notice.aircraft;
      const to=owners.get(row?.user_id);
      const remove=()=>db.from('expiry_notices').delete().eq('id',notice.id);
      if(!to || row.status!=='archived' || row.expires_at!==notice.expired_at){
        const {error}=await remove();
        if(error) throw error;
        return;
      }
      const result=await sendEmail({to,template:'listing.expired',deliveryKey:'expired-'+notice.id,
        vars:{aircraftTitle:row.title,date:date(row.expires_at)}});
      return accepted(result,remove);
    },stats);
  }
  return {archived,remindersSent};
});
