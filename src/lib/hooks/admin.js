import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../supabase';
import { authedPostJson } from '../authedFetch';

const groups = {
  listings:['pending','active','sold','rejected','archived'],
  applications:['pending','approved','rejected'],
  leads:['finance','insurance','valuation','contact'],
};
const fields = {'dealer.name':'dealer_name','aircraft.title':'aircraft_title',actionLabel:'action'};
const size = 25;

function useOpsPage(kind,status='all',type='all') {
  const [search,setSearch] = useState('');
  const column = kind==='content'?'date':'created_at';
  const [sort,setSort] = useState({field:column,direction:'desc'});
  const [page,setPage] = useState(1);
  const [revision,refresh] = useState(0);
  const refetch = useCallback(()=>refresh(v=>v+1),[]);
  const [result,setResult] = useState({loading:true});
  const [counts,setCounts] = useState({});
  const inbox = kind==='leads' || kind==='enquiries';
  const table = 'fs_ops_'+(inbox?'inbox':kind);

  useEffect(()=>{
    let current = true;
    const terms = groups[kind] || [];
    async function count(key) {
      let query = supabase.from(table).select('id',{head:true,count:'exact'});
      if(inbox) query=query.eq('is_enquiry',kind==='enquiries');
      if(key!=='total') query=query.eq(kind==='leads'?'type':'status',key);
      const {count,error}=await query;
      return [key,error?null:count];
    }
    Promise.all(['total',...terms].map(count)).then(entries=>{
      if(current) setCounts({...Object.fromEntries(entries),all:entries[0][1]});
    });
    return ()=>{current=false;};
  },[table,kind,inbox,revision]);

  useEffect(()=>{setPage(1);},[status,type,search,sort]);
  useEffect(()=>{
    let current=true;
    async function load() {
      setResult({loading:true});
      let query=supabase.from(table).select('*',{count:'exact'});
      if (inbox) query=query.eq('is_enquiry',kind==='enquiries');
      if (status!=='all') query=query.eq('status',status);
      if (type!=='all') query=query.eq('type',type);
      if (kind === 'leads' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(search.trim())) {
        query = query.eq('id', search.trim());
      } else if (search.trim()) query=query.ilike('search_text','%'+search.trim().slice(0,100)+'%');
      const {data,count,error}=await query.order(fields[sort?.field]||sort?.field||column,{ascending:sort?.direction==='asc'})
        .order('id').range((page-1)*size,page*size-1);
      if(!current) return;
      const totalPages=Math.max(1,Math.ceil(count/size));
      if(!error && totalPages<page) return setPage(totalPages);
      setResult({data,count,totalPages,error});
    }
    const timer=setTimeout(load,search?200:0);
    return ()=>{current=false;clearTimeout(timer);};
  },[table,page,kind,inbox,status,type,column,sort,search,revision]);

  useEffect(()=>{
    if (!inbox) return;
    const timer=setInterval(()=>{ if (document.visibilityState==='visible') refetch(); },30000);
    return ()=>clearInterval(timer);
  },[inbox,refetch]);
  const t={page,setPage,sort,setSort,search,setSearch,pageRows:result.data||[],totalPages:result.totalPages||1,
    filteredCount:result.count||0,counts,refetch,error:result.error};
  return {t,loading:result.loading,refetch};
}

async function change(path,body) {
  const {res,json} = await authedPostJson('/api/admin/'+path,body);
  if (!res.ok || !json?.ok) throw new Error(json?.error||'Change unavailable');
  return json;
}

export function useAdminListings(status) {
  const state=useOpsPage('listings',status);
  const actionFor={active:'approve',archived:'archive',sold:'sold',pending:'unpublish'};
  async function apply(id,action,reason){
    const {listing}=await change('listings',{id,action,reason});
    state.refetch();
    return listing;
  }
  async function bulkUpdateStatus(ids,next) {
    const queue=[...ids];
    let succeeded=0;
    async function worker(){
      while (queue.length) {
        try { await change('listings',{id:queue.shift(),action:actionFor[next]}); succeeded++; }
        catch { /* Report failures together after the batch. */ }
      }
    }
    await Promise.all(Array.from({length:4},worker));
    state.refetch();
    return {succeeded,failed:ids.length-succeeded};
  }
  return {...state,bulkUpdateStatus, updateStatus:(id,next)=>apply(id,actionFor[next]),
    rejectListing:(id,reason)=>apply(id,'reject',reason),
    setFeatured:(id,featured)=>apply(id,featured?'feature':'unfeature')};
}

export function useAdminUsers(){
  const state=useOpsPage('people');
  async function apply(action,userId,reason) {
    await change('users',{action,userId,reason});
    state.refetch();
  }
  return {...state,promoteToDealer:id=>apply('promote',id),suspendUser:(id,reason)=>apply('suspend',id,reason),
    unsuspendUser:id=>apply('unsuspend',id)};
}

export function useDealerApplications(status){
  const state=useOpsPage('applications',status);
  async function review(action,id,reason){
    await change('dealer-apps',{action,id,reason});
    state.refetch();
  }
  return {...state,approveApp:app=>review('approve',app.id),rejectApp:(id,reason)=>review('reject',id,reason)};
}

export function useAdminEnquiries(kind='enquiries',status,type){
  const state=useOpsPage(kind,status,type);
  async function updateStatus(id,next) {
    const {error}=await supabase.from('enquiries').update({status:next}).eq('id',id).select('id').single();
    if(error) throw error;
    state.refetch();
  }
  return {...state,updateStatus};
}

export function useAdminAudit(){ return useOpsPage('audit'); }

export function useNewsArticles(){
  const state=useOpsPage('content');
  async function save(query){
    const {data,error}=await query.select('id').single();
    if(error) throw error;
    state.refetch();
    return data;
  }
  return {...state,createArticle:patch=>save(supabase.from('news_articles').insert(patch)),
    updateArticle:(id,patch)=>save(supabase.from('news_articles').update(patch).eq('id',id)),
    deleteArticle:id=>save(supabase.from('news_articles').delete().eq('id',id))};
}
