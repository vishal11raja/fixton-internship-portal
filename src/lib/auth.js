import { useEffect, useState } from 'react'
import { supabase, supabaseConfigError } from './supabase.js'

export function authErrorMessage(error) {
  switch (error?.code) {
    case 'email_not_confirmed': return 'Verify your email before signing in.'
    case 'invalid_credentials': return 'The email or password is incorrect.'
    case 'weak_password': return 'Choose a stronger password that meets the project password rules.'
    case 'user_already_exists':
    case 'email_exists': return 'Try signing in or request another verification email.'
    case 'signup_disabled': return 'Student registration is currently disabled.'
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit': return 'Too many requests. Wait a moment and try again.'
    default: return 'The authentication request could not be completed. Try again.'
  }
}

function verificationError() {
  const { search, hash } = window.location
  const params = [new URLSearchParams(search), new URLSearchParams(hash.slice(1))]
  return params.some((query) => query.has('error') || query.has('error_code'))
    ? 'The verification link could not be used. Request a new email or sign in if you already verified your address.'
    : ''
}

export function useAuth() {
  const [session, setSession] = useState(undefined)
  const [identity, setIdentity] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [logout, setLogout] = useState('')
  const [linkError, setLinkError] = useState(verificationError)

  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      // Supabase operations run in a separate effect, outside the Auth callback.
      if (nextSession) setLinkError('')
      setSession((current) => current?.access_token && current.access_token === nextSession?.access_token ? current : nextSession)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!session) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)])
    const token = session.access_token

    async function resolveIdentity() {
      const { data: { user }, error } = await supabase.auth.getUser(token)
      if (error || !user || user.id !== session.user.id) return { message: 'Unable to verify your session. Try again or sign out.' }
      if (!user.email_confirmed_at) return { message: 'Verify your email before accessing the portal.' }

      const [roleResult, profileResult] = await Promise.all([
        supabase.from('user_roles').select('role').eq('user_id', user.id).abortSignal(signal).maybeSingle(),
        supabase.from('profiles').select('id,name,email,college,department').eq('id', user.id).abortSignal(signal).maybeSingle(),
      ])
      const role = roleResult.data?.role
      if (roleResult.error || profileResult.error) return { message: 'Unable to load your account access. Try again or sign out.' }
      if (!['admin', 'student'].includes(role) || !profileResult.data) {
        return { message: 'Your portal profile or role is missing. Contact the portal administrator.' }
      }
      return { role, profile: profileResult.data }
    }

    function failed(message) {
      if (!controller.signal.aborted) setIdentity({ session, attempt, message })
    }

    function timedOut() { failed('Account verification timed out. Try again or sign out.') }
    signal.addEventListener('abort', timedOut, { once: true })
    resolveIdentity().then((account) => {
      if (!signal.aborted) setIdentity({ session, attempt, ...account })
    }).catch(() => {
      if (!signal.aborted) failed('Unable to verify your account. Try again or sign out.')
    }).finally(() => signal.removeEventListener('abort', timedOut))

    return () => controller.abort()
  }, [session, attempt])

  async function signOut() {
    setLogout('pending')
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
      setSession(null)
      setIdentity(null)
      setLogout('')
    } catch {
      setLogout('failed')
    }
  }

  const controls = { signOut, retry: () => setAttempt((value) => value + 1) }
  if (supabaseConfigError) return { status: 'config', message: supabaseConfigError }
  if (logout === 'pending') return { status: 'loading', message: 'Signing out…' }
  if (logout === 'failed') return { ...controls, status: 'error', signOutOnly: true, message: 'Sign-out failed. Retry to finish signing out.' }
  if (session === null) return { status: 'anonymous', message: linkError }
  if (!session || identity?.session !== session || identity.attempt !== attempt) {
    return { status: 'loading', message: 'Verifying your account…' }
  }
  if (identity.message) return { ...controls, status: 'error', message: identity.message }
  return { ...controls, status: 'ready', role: identity.role, profile: identity.profile }
}
