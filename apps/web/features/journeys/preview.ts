// Professional-review content is never available on the production domain or
// production database. No client parameter or plan name can enable it.
export function curriculumPreviewEnabled(env: Record<string, string | undefined>) {
  return env.VERCEL_ENV === 'preview'
    && env.NEXT_PUBLIC_SUPABASE_URL === 'https://nxppfepdgvevlmthzacc.supabase.co';
}
