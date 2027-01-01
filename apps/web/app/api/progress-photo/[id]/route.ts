import { legacyFeatureAvailable } from '../../../../features/safety/release-boundary';
import { createClient } from '../../../../lib/supabase/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Vary': 'Cookie',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const unavailable = () => new Response(null, { status: 404, headers });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!legacyFeatureAvailable()) return unavailable();
  try {
    const { id } = await params;
    if (!uuid.test(id)) return unavailable();
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return unavailable();

    // The same user-scoped client performs the lookup and byte download.
    // No service-role access, caller-supplied path, redirect or bearer URL.
    const lookup = () => supabase.from('progress_photos')
      .select('storage_path').eq('id', id).eq('user_id', user.id).maybeSingle();
    const { data: row, error } = await lookup();
    const path = row?.storage_path;
    if (error || typeof path !== 'string' || !path.startsWith(user.id + '/')
      || path.split('/').some(part => !part || part === '.' || part === '..')
      || /[\\%?#\u0000-\u001f\u007f]/.test(path)) return unavailable();

    const { data: blob, error: mediaError } = await supabase.storage.from('progress-photos').download(path);
    if (mediaError || !blob || !allowedTypes.has(blob.type) || blob.size === 0 || blob.size > 10 * 1024 * 1024)
      return unavailable();

    // Recheck the reference/active-account RLS on a fresh request after download.
    const latest = await lookup();
    if (latest.error || latest.data?.storage_path !== path) return unavailable();
    return new Response(blob, { headers: { ...headers, 'Content-Type': blob.type } });
  } catch {
    return unavailable();
  }
}
