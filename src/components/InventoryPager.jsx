export default function InventoryPager({page,setPage,totalPages,error,refetch}) {
  if(error) return <p role="alert">Data unavailable. <button type="button" onClick={refetch}>Try again</button></p>;
  if(!(totalPages>1)) return null;
  return <nav aria-label="Results pages" className="fs-pagination">
    <button className="fs-btn fs-btn-ghost" type="button" disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</button>
    <span aria-live="polite">Page {page} of {totalPages}</span>
    <button className="fs-btn fs-btn-ghost" type="button" disabled={page>=totalPages} onClick={()=>setPage(page+1)}>Next</button>
  </nav>;
}
