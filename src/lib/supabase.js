import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

function validateConfig() {
  const missing = [
    !url && 'VITE_SUPABASE_URL',
    !publishableKey && 'VITE_SUPABASE_PUBLISHABLE_KEY',
  ].filter(Boolean)
  if (missing.length) {
    const location = import.meta.env.DEV ? '.env.local' : 'the deployment environment'
    return 'Missing ' + missing.join(' and ') + ' in ' + location + '.'
  }

  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
    return 'VITE_SUPABASE_PUBLISHABLE_KEY must be a Supabase publishable key.'
  }

  try {
    const project = new URL(url)
    if (project.protocol === 'https:' && !project.username && !project.password &&
      project.pathname === '/' && !project.search && !project.hash) return null
  } catch {
    // The diagnostic below avoids printing the configuration value.
  }
  return 'VITE_SUPABASE_URL must be the HTTPS project base URL.'
}

export const supabaseConfigError = validateConfig()
export const supabase = supabaseConfigError ? null : createClient(url, publishableKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})

export async function checkSupabaseConnection(signal) {
  if (supabaseConfigError) return { status: 'config', message: supabaseConfigError }

  const timeout = AbortSignal.timeout(8000)
  try {
    // The public Auth settings endpoint is read-only and requires no user session.
    const response = await fetch(new URL('/auth/v1/settings', url), {
      headers: { apikey: publishableKey },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error',
      cache: 'no-store',
    })
    if (!response.ok) return { status: 'http-error', message: 'Auth request failed (HTTP ' + response.status + ').' }

    const settings = await response.json()
    if (typeof settings?.external !== 'object' || !settings.external) {
      return { status: 'unexpected', message: 'Unexpected Auth response. Check the project URL.' }
    }
    return { status: 'reachable', message: 'Supabase Auth: reachable' }
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeout.aborted) return { status: 'network', message: 'Auth request timed out.' }
    if (error instanceof SyntaxError) return { status: 'unexpected', message: 'Unexpected Auth response. Check the project URL.' }
    return { status: 'network', message: 'Auth request could not reach the service.' }
  }
}
