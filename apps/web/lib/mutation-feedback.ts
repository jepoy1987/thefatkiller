/** Only a confirmed mutation result may trigger a success navigation. */
export type MutationResult =
  | { ok: true; href: string }
  | { ok: false; message: string; uncertain?: true };

export const confirmedMutation = (href: string): MutationResult => ({ ok: true, href });
export const rejectedMutation = (message: string): MutationResult => ({ ok: false, message });
export const uncertainMutation = (): MutationResult => ({
  ok: false,
  uncertain: true,
  message: 'The write could not be confirmed. Check saved entries before trying again.',
});

// A transport failure or unexpected server code does not prove that a write
// failed. Only known statement/constraint/validation rejections permit retry.
export function mutationWriteFailure(error: { code?: string } | null | undefined, message: string): MutationResult {
  const code = error?.code ?? '';
  return /^(?:22|23|28|42|44)[0-9A-Z]{3}$|^P000[12]$/.test(code)
    ? rejectedMutation(message)
    : uncertainMutation();
}
