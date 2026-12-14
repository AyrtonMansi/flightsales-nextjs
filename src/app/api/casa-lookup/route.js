import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rateLimit, callerIp } from '@/lib/ratelimit';

export const runtime='nodejs';
export async function GET(request) {
  const match=/^(?:VH[ -]?)?([A-Z0-9]{3})$/.exec(new URL(request.url).searchParams.get('rego')?.trim().toUpperCase() || '');
  if (!match) return Response.json({error:'Enter an Australian registration such as VH-ABC.'},{status:400});
  const limited=await rateLimit('casa-lookup:'+callerIp(request),{limit:10,windowMs:60000});
  if (!limited.ok) return Response.json({error:'Please wait a minute or enter the details manually.'},
    {status:429,headers:{'Retry-After':String(limited.retryAfter)}});
  const mark=match[1];
  try {
    const {aircraft,date}=JSON.parse(await readFile(join(process.cwd(),'launch/registry',mark[0]+'.json'),'utf8'));
    const age=(Date.now()-Date.parse(date+'T00:00:00Z'))/86400000;
    if (!Number.isFinite(age) || age< -1 || age>31) throw new Error('refresh required');
    if (!aircraft[mark]) return Response.json({error:'No match in this register. Check the rego or enter details manually.'},{status:404});
    const [manufacturer,model,year,category,mtow_kg]=aircraft[mark];
    return Response.json({registration:'VH-'+mark,manufacturer,model,year,category,mtow_kg,date},
      {headers:{'Cache-Control':'private, no-store'}});
  } catch {
    return Response.json({available:false,error:'Register unavailable. Enter details manually.'},{status:503});
  }
}
