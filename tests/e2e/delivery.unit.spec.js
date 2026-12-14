import { test, expect } from '@playwright/test';
import { deliverBatch,accepted } from '../../src/lib/delivery';
import { renderTemplate } from '../../src/lib/emailTemplates';
import { readPages } from '../../src/lib/pages';

test('only accepted messages advance delivery records',async()=>{
  let stamped=0;
  const stamp=()=>{stamped++;return {};};
  expect(await accepted({ok:false},stamp)).toBe(false);
  expect(stamped).toBe(0);
  expect(await accepted({ok:true},stamp)).toBe(true);
  expect(stamped).toBe(1);
  await expect(accepted({ok:true},()=>({error:new Error('unavailable')}))).rejects.toThrow('unavailable');
});
test('batches isolate failures and keep concurrency bounded',async()=>{
  let active=0,peak=0;
  const stats={sent:0,walked:0,failed:0};
  await deliverBatch(Array.from({length:50},(_,i)=>i),async i=>{
    peak=Math.max(peak,++active);
    await new Promise(r=>setTimeout(r,1));active--;
    if(i===10) throw new Error();
    return i!==15;
  },stats);
  expect(peak).toBe(4);
  expect(stats).toEqual({walked:50,sent:48,failed:2});
});
test('expiry and reminder emails give different actions and preserve digest filters',()=>{
  const vars={aircraftTitle:'Test 182',date:'12 Dec'};
  expect(renderTemplate('listing.renewal',vars).text).toContain('Renew for 60 days');
  expect(renderTemplate('listing.expired',vars).text).toContain('Resubmit for review');
  const digest=renderTemplate('search.digest',{queryString:'make=Cessna&state=QLD',matchCount:3,searchName:'Search'});
  expect(digest.text).toContain('/buy?make=Cessna&state=QLD');
});
test('crawler pagination walks past the REST row cap',async()=>{
  const items=Array.from({length:1007},(_,id)=>({id:id+1}));
  function build(){return {order(){return this;},limit(n){return {data:items.slice(0,n),gt:(_,cursor)=>({data:items.slice(cursor,cursor+n)})};}};}
  expect(await readPages(build)).toEqual(items);
});
for(const name of ['expire-listings','onboarding-emails','saved-search-digest']){
  test(name+' rejects anonymous requests',async({request})=>{
    expect((await request.get('/api/cron/'+name)).status()).toBe(401);
  });
}
