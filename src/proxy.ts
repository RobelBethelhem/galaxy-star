import { getSessionCookie } from 'better-auth/cookies';
import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { routing } from './i18n/routing';

/** Locale routing for the public website: `/x` is English, `/am/x` Amharic. */
const intl = createMiddleware(routing);

/** The CRM screens without a session: sign-in, two-step code, invitation and password reset. */
const PUBLIC_ADMIN = /^\/admin\/(login|invite|reset)(\/|$)/;

/**
 * The CRM (`/admin/…`): requests without a session cookie go to the sign-in page, which returns to the page asked
 * for. Only the cookie's presence is checked here; every page, action and API route validates the session itself
 * (src/server/auth/guards.ts). The page's path is passed on as `x-crm-path` for those redirects.
 */
function admin(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.set('x-crm-path', `${pathname}${search}`);
  if (!PUBLIC_ADMIN.test(pathname) && !getSessionCookie(request, { cookiePrefix: 'gs' })) {
    const login = new URL('/admin/login', request.url);
    if (pathname !== '/admin/dashboard') login.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(login);
  }
  return NextResponse.next({ request: { headers } });
}

export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return admin(request);
  return intl(request);
}

export const config = {
  // Everything except API routes, the dev-only design renderer, media/fonts/brand files, Next.js internals and any
  // path with a file extension.
  matcher: ['/((?!api|dev|media|fonts|brand|_next|_vercel|.*\\..*).*)'],
};
