const encoder = new TextEncoder()
const MAX_BODY_BYTES = 4096
const MAX_CLOCK_SKEW = 300

function reply(status, result) {
  return Response.json({ result }, { status, headers: { 'cache-control': 'no-store' } })
}

async function readBody(request) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BODY_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
    const body = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      body.set(chunk, offset)
      offset += chunk.byteLength
    }
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body)
  } finally {
    reader.releaseLock()
  }
}

function isResponse(payload) {
  return payload?.emailCollectionType === 'VERIFIED' &&
    typeof payload.token === 'string' && /^FXP-[0-9a-f]{64}$/.test(payload.token) &&
    typeof payload.email === 'string' && payload.email.length <= 254 && /^[^@\s]+@[^@\s]+$/.test(payload.email) &&
    typeof payload.formId === 'string' && /^[A-Za-z0-9_-]{5,200}$/.test(payload.formId) &&
    typeof payload.responseId === 'string' && /^[A-Za-z0-9_-]{1,400}$/.test(payload.responseId) &&
    typeof payload.submittedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(payload.submittedAt) &&
    Number.isFinite(Date.parse(payload.submittedAt))
}

export function createWebhook({ secret, verifySubmission, now = Date.now }) {
  return async (request) => {
    if (request.method !== 'POST') return reply(405, 'method_not_allowed')
    if (!secret || secret.length < 32) return reply(503, 'service_unavailable')
    const timestamp = request.headers.get('x-fixton-timestamp') ?? ''
    const signature = request.headers.get('x-fixton-signature') ?? ''
    if (!/^\d{10}$/.test(timestamp) || Math.abs(Math.floor(now() / 1000) - Number(timestamp)) > MAX_CLOCK_SKEW ||
      !/^v1=[0-9a-f]{64}$/.test(signature)) return reply(401, 'unauthorized')

    let body
    try { body = await readBody(request) } catch { return reply(400, 'invalid_body') }
    if (body === null) return reply(413, 'body_too_large')
    const signatureBytes = Uint8Array.from(signature.slice(3).match(/../g), (part) => parseInt(part, 16))
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
    if (!await crypto.subtle.verify('HMAC', key, signatureBytes, encoder.encode(timestamp + '.' + body))) {
      return reply(401, 'unauthorized')
    }

    let payload
    try { payload = JSON.parse(body) } catch { return reply(422, 'rejected') }
    if (!isResponse(payload)) return reply(422, 'rejected')
    try {
      const result = await verifySubmission(payload)
      if (result === 'accepted' || result === 'duplicate') return reply(200, result)
      if (result === 'rejected') return reply(422, result)
    } catch {
      // Delivery retries are safe. Do not log tokens, respondent identities or secrets.
    }
    return reply(503, 'retry')
  }
}
