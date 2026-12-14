import { NextResponse } from 'next/server';
import { controlledRelease, launchFile, publicMarketOpen } from './lib/release';

function hidden() {
  return new NextResponse('Page unavailable', {
    status:404, headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex','Content-Type':'text/plain; charset=utf-8'},
  });
}
export async function proxy(request) {
  if (!controlledRelease()) return NextResponse.next();
  const path=request.nextUrl.pathname;
  const read=['GET','HEAD'].includes(request.method);
  // A local production rewrite can enter Proxy a second time. This route
  // serves only files on the same allowlist, never app or arbitrary paths.
  if (path.startsWith('/prelaunch/')) {
    return read && launchFile(path.slice('/prelaunch'.length)) ? NextResponse.next() : hidden();
  }
  if (read && path==='/operations/intake') return NextResponse.next();
  if (path==='/api/webhooks/resend') return request.method==='POST' ? NextResponse.next() : hidden();
  // These entry points independently verify user, origin, MFA and purpose.
  if (['/api/buyer-alerts','/api/admin/intake','/api/cron/launch-delivery','/api/account','/api/reservations'].includes(path)) return NextResponse.next();
  if (read && launchFile(path) && !['/robots.txt','/index.html'].includes(path)) {
    return NextResponse.rewrite(new URL('/prelaunch'+path,request.url));
  }
  const open=await publicMarketOpen();
  if (open) {
    if (path==='/index.html') return NextResponse.redirect(new URL('/',request.url),307);
    return NextResponse.next();
  }
  if (read && (path==='/' || launchFile(path))) {
    const dest=request.nextUrl.clone();
    dest.pathname='/prelaunch'+(path==='/'?'/index.html':path);
    return NextResponse.rewrite(dest);
  }
  return hidden();
}

export const config = { matcher: ['/((?!_next/static/).*)'] };
