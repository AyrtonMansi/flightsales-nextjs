// Stable cursor for scheduled jobs and crawler feeds. Always construct a
// fresh query so each page has a single cursor and its own abort lifecycle.
export async function* pages(build,size=250) {
  let cursor;
  for (;;) {
    let query=build().order('id').limit(size);
    if (cursor) query=query.gt('id',cursor);
    const {data,error}=await query;
    if (error) throw error;
    if (!data?.length) return;
    const next=data.at(-1).id;
    if (!next || next===cursor) throw new Error('Pagination stopped advancing');
    yield data;
    if(data.length<size) return;
    cursor=next;
  }
}

export async function readPages(build) {
  const rows=[];
  for await(const page of pages(build)) rows.push(...page);
  return rows;
}
