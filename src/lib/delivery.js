// Small, restartable batches. The caller advances a cursor only after
// delivery. Independent failures are counted without dropping the batch.
export async function deliverBatch(rows,processRow,stats,concurrency=4) {
  let index=0;
  async function worker(){
    while(index<rows.length) {
      const row=rows[index++];
      stats.walked++;
      try {
        const result=await processRow(row);
        if(result===true) stats.sent++;
        if(result===false) stats.failed++;
      } catch {stats.failed++;}
    }
  }
  await Promise.all(Array.from({length:Math.min(rows.length,concurrency)},worker));
}

export async function accepted(result,record){
  if (!result?.ok) return false;
  const {error}=await record();
  if (error) throw error;
  return true;
}
