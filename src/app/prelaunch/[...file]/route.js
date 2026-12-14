import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { launchFile } from '@/lib/release';

export const dynamic='force-dynamic';
export const runtime='nodejs';
const mime={
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8',
  '.json':'application/json; charset=utf-8',
};

export async function GET(request,{params}) {
  const path='/'+(await params).file.join('/');
  if (!launchFile(path)) return new Response(null,{status:404});
  try {
    const body=await readFile(join(process.cwd(),'launch',path));
    return new Response(body,{headers:{
      'Content-Type':mime[extname(path)],
      'Cache-Control':/^\/(assets|registry)\//.test(path)?'public, max-age=3600':'private, no-store',
      'Referrer-Policy':'no-referrer',
      'X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    }});
  } catch {
    return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  }
}
