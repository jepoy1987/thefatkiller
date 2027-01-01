import { releaseRouteDecision } from './features/safety/release-boundary';
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data: { user }, error } = await supabase.auth.getUser();
  const decision = releaseRouteDecision(request.nextUrl.pathname, request.method, !error && !!user);
  if (decision === 'allow') return response;
  const rejected = decision === 'deny'
    ? new NextResponse(null, { status: 403 })
    : NextResponse.redirect(new URL(decision === 'setup' ? '/safety/setup' : decision === 'member' ? '/member' : '/login', request.url));
  response.cookies.getAll().forEach(cookie => rejected.cookies.set(cookie));
  rejected.headers.set('Cache-Control', 'private, no-store');
  return rejected;
}

// Next 15.5 supports Node middleware; Supabase's client uses Node process APIs.
// Preserve the original request matcher and Auth cookie refresh behavior.
export const config = { runtime: 'nodejs', matcher: ['/((?!_next/static|_next/image|favicon.ico|icons/|images/).*)'] };
