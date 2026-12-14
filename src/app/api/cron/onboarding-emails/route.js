import { sendEmail } from '../../../../lib/email';
import { accepted } from '../../../../lib/delivery';
export const runtime='nodejs';
import { scheduled } from '../../../../lib/cron';
import { deliverBatch } from '../../../../lib/delivery';
import { pages } from '../../../../lib/pages';

export const GET=scheduled(async(db,now,stats)=>{
  const ago=days=>new Date(now-days*86400000).toISOString();
  const totals={};
  for(const [step,lo,hi] of [['day2',2,7],['day7',7,14]]){
    const before=stats.sent;
    const build=()=>db.from('fs_onboarding').select('*').gte('created_at',ago(hi)).lt('created_at',ago(lo))
      .or('onboarding_step_sent.is.null,onboarding_step_sent.neq.'+step);
    for await(const batch of pages(build,100)){
      await deliverBatch(batch,async u=>{
        if(u.onboarding_step_sent==='day7') return;
        const result=await sendEmail({to:u.email,template:'onboarding.'+step,deliveryKey:step+'-'+u.id,
          vars:{firstName:u.full_name?.split(' ')[0]}});
        return accepted(result,()=>db.from('profiles').update({onboarding_step_sent:step})
          .eq('id',u.id).select('id').single());
      },stats);
    }
    totals[step+'Sent']=stats.sent-before;
  }
  return totals;
});
