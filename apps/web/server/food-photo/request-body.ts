// Limit the request stream before multipart decoding. All limits are chosen
// by the server, never by request parameters. No upload bytes are logged.
type BodyResult = { ok: true; bytes: Uint8Array<ArrayBuffer> }
  | { ok: false; status: 400 | 408 | 413 | 415; error: string };

const MAX_CHUNKS = 8192;
const READ_DEADLINE_MS = 20_000;
const fail = (status: 400 | 408 | 413 | 415): BodyResult => ({
  ok: false, status,
  error: status === 413 ? 'Choose a photo up to 3 MB.'
    : status === 408 ? 'The upload timed out. Please try again or log manually.'
    : status === 415 ? 'Choose an uncompressed photo upload.'
    : 'The upload could not be read. Please try again or log manually.',
});

export async function readPhotoRequestBody(
  request: Request, limit: number, deadlineMs = READ_DEADLINE_MS,
): Promise<BodyResult> {
  const encoding = request.headers.get('content-encoding');
  if (encoding !== null && encoding.toLowerCase() !== 'identity') return fail(415);
  const header = request.headers.get('content-length');
  if (header !== null && !/^\d{1,9}$/.test(header)) return fail(400);
  const declared = header === null ? null : Number(header);
  if (declared !== null && declared > limit) return fail(413);
  if (request.signal.aborted) return fail(408);
  if (!request.body || declared === 0) return fail(400);
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try { reader = request.body.getReader(); } catch { return fail(400); }
  const bytes = new Uint8Array(limit);
  let size = 0;
  let chunks = 0;
  let completed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = () => {};
  const timeout = new Promise<'timeout'>(resolve => {
    abort = () => resolve('timeout');
    request.signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(abort, deadlineMs);
    if (request.signal.aborted) abort();
  });
  try {
    while (true) {
      const result = await Promise.race([reader.read(), timeout]);
      if (result === 'timeout' || request.signal.aborted) return fail(408);
      if (result.done) {
        completed = true;
        if (!size || (declared !== null && declared !== size)) return fail(400);
        return { ok: true, bytes: bytes.subarray(0, size) };
      }
      if (++chunks > MAX_CHUNKS) return fail(413);
      const chunk = result.value;
      if (!(chunk instanceof Uint8Array)) return fail(400);
      if (chunk.byteLength > limit - size) return fail(413);
      bytes.set(chunk, size);
      size += chunk.byteLength;
    }
  } catch { return fail(request.signal.aborted ? 408 : 400); }
  finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', abort);
    if (!completed) void reader.cancel().catch(() => {});
    try { reader.releaseLock(); } catch { /* Never expose stream errors. */ }
  }
}
