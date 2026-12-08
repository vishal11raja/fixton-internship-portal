import { createWebhook } from './webhook.mjs'

const url = Deno.env.get('SUPABASE_URL')
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

Deno.serve(createWebhook({
  secret: Deno.env.get('FORMS_WEBHOOK_SECRET'),
  async verifySubmission(payload: { token: string; email: string; formId: string; responseId: string; submittedAt: string }) {
    if (!url || !serviceKey) throw new Error('Storage configuration missing')
    const response = await fetch(new URL('/rest/v1/rpc/verify_form_submission', url), {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: 'Bearer ' + serviceKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        p_token: payload.token, p_email: payload.email, p_form_id: payload.formId,
        p_response_id: payload.responseId, p_submitted_at: payload.submittedAt,
      }),
      signal: AbortSignal.timeout(12000),
    })
    if (!response.ok) throw new Error('Database request failed')
    return response.json()
  },
}))
