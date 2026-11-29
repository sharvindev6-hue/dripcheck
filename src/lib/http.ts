// Bounded JSON body reader for route handlers.
//
// Next route handlers otherwise buffer an unbounded request body before the
// first zod check runs. A signed-in client could send hundreds of megabytes of
// JSON and force the process to hold all of it. `readJsonBody` enforces the
// cap twice: once from Content-Length (cheap, before reading) and once from
// the actual decoded byte length (which also covers chunked requests that
// omit Content-Length).

export const MAX_JSON_BODY_BYTES = 32 * 1024

export type JsonBodyResult =
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; error: 'bad_json' | 'payload_too_large' }

const encoder = new TextEncoder()

export async function readJsonBody(
  request: Request,
  maxBytes: number = MAX_JSON_BODY_BYTES
): Promise<JsonBodyResult> {
  const declared = Number(request.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, status: 413, error: 'payload_too_large' }
  }

  let text: string
  try {
    text = await request.text()
  } catch {
    return { ok: false, status: 400, error: 'bad_json' }
  }

  if (encoder.encode(text).byteLength > maxBytes) {
    return { ok: false, status: 413, error: 'payload_too_large' }
  }

  try {
    return { ok: true, data: JSON.parse(text) }
  } catch {
    return { ok: false, status: 400, error: 'bad_json' }
  }
}
