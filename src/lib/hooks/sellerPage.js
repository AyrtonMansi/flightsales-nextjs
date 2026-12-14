import {useState,useEffect,useCallback} from 'react';
import {supabase} from '../supabase';
import {isSupabaseConfigured} from './_shared';

export function useSellerPage(userId,kind,filter='all') {
  const [page,setPage]=useState(1);
  const [revision,refresh]=useState(0);
  const refetch=useCallback(()=>refresh(r=>r+1),[]);
  const [result,setResult]=useState({loading:true});
  const [summary,setSummary]=useState(null);
  const size=20;
  const inbox=kind==='enquiries';
  useEffect(()=>{setPage(1);},[filter,userId]);
  useEffect(()=>{
    if(!userId || !isSupabaseConfigured() || userId.startsWith('demo-')) {
      setResult({data:[],count:0});
      return;
    }
    let current=true;
    const load=async()=>{
      let query=inbox
        ?supabase.from('enquiries').select('*,aircraft:aircraft!inner(id,title,rego,price,user_id)',{count:'exact'}).eq('aircraft.user_id',userId)
        :supabase.from('aircraft').select('*,enquiries(count)',{count:'exact'}).eq('user_id',userId);
      if(inbox){
        if(filter==='open') query=query.not('status','in','(sold,archived,spam)');
        else if(filter==='closed') query=query.in('status',['sold','archived']);
        else if(filter==='contacted') query=query.in('status',['contacted','replied']);
        else if(filter==='all') query=query.neq('status','spam');
        else query=query.eq('status',filter);
      }
      const result=await query.order('created_at',{ascending:false}).order('id').range((page-1)*size,page*size-1);
      if(!current) return;
      if(!result.error && page>1 && !result.data?.length) return setPage(Math.max(1,Math.ceil(result.count/size)));
      setResult({...result,userId});
      if(inbox){
        const {data}=await supabase.rpc('fs_seller_totals');
        if(current && data && !Array.isArray(data)) setSummary({userId,data});
      }
    };
    setResult({loading:true});
    load();
    const timer=inbox && setInterval(()=>{if(document.visibilityState==='visible') load();},30000);
    return ()=>{current=false;if(timer) clearInterval(timer);};
  },[userId,page,filter,inbox,revision]);
  const rows=result.userId===userId && result.data || [];
  return {rows,stats:summary?.userId===userId?summary?.data:null,loading:!!result.loading,refetch,
    pager:{page,setPage,totalPages:Math.ceil((result.count||0)/size),error:result.error,refetch}};
}
