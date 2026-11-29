import { describe, expect, it } from 'vitest'
import { MAX_JSON_BODY_BYTES, readJsonBody } from './http'

function post(body: string): Request {
  return new Request('https://dripcheck.test/api/example', {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json' },
  })
}

describe('readJsonBody', () => {
  it('parses a valid body', async () => {
    const result = await readJsonBody(post('{"occasion":"casual"}'))
    expect(result).toEqual({ ok: true, data: { occasion: 'casual' } })
  })

  it('rejects malformed JSON', async () => {
    expect(await readJsonBody(post('{not json'))).toMatchObject({
      ok: false,
      status: 400,
      error: 'bad_json',
    })
  })

  it('rejects a body over the limit even without Content-Length', async () => {
    const body = JSON.stringify({ note: 'x'.repeat(MAX_JSON_BODY_BYTES) })
    expect(await readJsonBody(post(body))).toMatchObject({
      ok: false,
      status: 413,
      error: 'payload_too_large',
    })
  })

  it('honours a smaller per-route limit', async () => {
    expect(await readJsonBody(post('{"a":"1234567890"}'), 8)).toMatchObject({
      ok: false,
      status: 413,
    })
  })
})
