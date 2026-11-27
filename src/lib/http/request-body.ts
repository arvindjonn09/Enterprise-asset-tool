import 'server-only';

import { PublicError } from '@/lib/http/http-errors';

export async function readJsonObject(request: Request, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new PublicError('Content-Type must be application/json.', 415);
  }
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new PublicError('Request body is too large.', 413);
  if (!request.body) throw new PublicError('A JSON request body is required.');

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new PublicError('Request body is too large.', 413);
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new PublicError('Request body must be a JSON object.');
    }
    return value as Record<string, unknown>;
  } catch {
    throw new PublicError('Request body must contain a valid JSON object.');
  }
}
