export function localSafetyFoundationEnabled(env: Record<string, string | undefined>): boolean {
  if (env.TFK_LOCAL_SAFETY_FOUNDATION !== 'true' || env.VERCEL !== undefined || env.VERCEL_ENV !== undefined) return false;
  try {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? '');
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)
      && !!url.port && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
  } catch { return false; }
}

type Document = { version: string; text: string; digest: string };
type Restricted = { stage: 'policy_unavailable' | 'eligibility_required' | 'restricted' };
type Eligible = {
  stage: 'notices_required' | 'processing_required' | 'setup_required' | 'tracking_ready';
  policyId: string; terms: Document; privacy: Document; processing: Document; checkedInToday: boolean;
};
export type TrackingStatus = Restricted | Eligible;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const document = (v: unknown): v is Document => record(v) &&
  typeof v.version === 'string' && v.version.length > 0 && v.version.length <= 80 &&
  typeof v.text === 'string' && v.text.length > 0 && v.text.length <= 20000 &&
  typeof v.digest === 'string' && /^[0-9a-f]{64}$/.test(v.digest);

export function parseTrackingStatus(v: unknown): TrackingStatus | null {
  if (!record(v)) return null;
  if (v.stage === 'policy_unavailable' || v.stage === 'eligibility_required' || v.stage === 'restricted') return { stage: v.stage };
  if (v.stage !== 'notices_required' && v.stage !== 'processing_required' && v.stage !== 'setup_required' && v.stage !== 'tracking_ready') return null;
  if (typeof v.policyId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.policyId)
    || !document(v.terms) || !document(v.privacy) || !document(v.processing) || typeof v.checkedInToday !== 'boolean'
    || (v.stage !== 'tracking_ready' && v.checkedInToday)) return null;
  return { stage: v.stage, policyId: v.policyId, terms: v.terms, privacy: v.privacy, processing: v.processing, checkedInToday: v.checkedInToday };
}
