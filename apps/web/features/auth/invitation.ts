export type InvitationState = {
  kind: 'idle' | 'retry' | 'invalid' | 'recovery';
  message: string;
};

// A provider-issued token hash is a one-time credential, not arbitrary URL data.
export function isInvitationToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{32,256}$/.test(value);
}

// Accept exactly the one-time hash in the fragment. Never accept access/refresh
// tokens, a caller-selected OTP type, or a redirect destination.
export function readInvitationFragment(fragment: string): string | null {
  if (!fragment.startsWith('#') || fragment.length > 1024) return null;
  const params = new URLSearchParams(fragment.slice(1));
  const values = params.getAll('token_hash');
  return [...params.keys()].length === 1 && values.length === 1 && isInvitationToken(values[0]) ? values[0] : null;
}
