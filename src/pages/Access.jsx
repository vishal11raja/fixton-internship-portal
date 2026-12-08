import { useState } from 'react'
import { ArrowRight, ShieldCheck, UserRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Brand, PageTitle } from '../components/Shell.jsx'
import { authErrorMessage } from '../lib/auth.js'
import { supabase } from '../lib/supabase.js'

const registrationFields = [
  ['name', 'Full name', 'text', 'name'],
  ['email', 'Email', 'email', 'email'],
  ['phone', 'Phone number', 'tel', 'tel'],
  ['college', 'College name', 'text'],
  ['department', 'Department', 'text'],
  ['year', 'Year of study', 'number'],
  ['password', 'Password', 'password', 'new-password'],
]
const loginFields = [registrationFields[1], ['password', 'Password', 'password', 'current-password']]

export default function Access({ mode, initialError }) {
  const [notice, setNotice] = useState(initialError ? { error: true, text: initialError } : null)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [canResend, setCanResend] = useState(false)
  const register = mode === 'register'
  const admin = mode === 'admin'
  const fields = register ? registrationFields : loginFields
  const emailRedirectTo = new URL('/login', window.location.origin).href

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const address = email.trim()
    const password = form.get('password')
    const profile = register ? Object.fromEntries(
      ['name', 'college', 'department', 'phone', 'year'].map((key) => [key, form.get(key).trim()])
    ) : null
    if (!address || (profile && Object.values(profile).some((value) => !value))) {
      setNotice({ error: true, text: 'Fill in every field.' })
      return
    }

    setBusy(true)
    setNotice(null)
    setCanResend(false)
    try {
      const credentials = { email: address, password }
      const { data, error } = register
        ? await supabase.auth.signUp({ ...credentials, options: { data: profile, emailRedirectTo } })
        : await supabase.auth.signInWithPassword(credentials)
      if (error) throw error
      if (data.session) return // The authenticated role determines the destination.
      if (!register) throw new Error('Missing session')
      setCanResend(true)
      setNotice({ text: 'Open the confirmation link in your email to verify your address. If you already have an account, sign in instead.' })
    } catch (error) {
      setCanResend(error?.code === 'email_not_confirmed')
      setNotice({ error: true, text: authErrorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    if (!email.trim() || busy) return
    setBusy(true)
    setNotice(null)
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo } })
      if (error) throw error
      setNotice({ text: 'If verification is pending, check your inbox for a new link.' })
    } catch (error) {
      setNotice({ error: true, text: authErrorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return <div className="access"><Brand /><section className="panel access-card">
    <span className="icon-box">{admin ? <ShieldCheck /> : <UserRound />}</span>
    <PageTitle title={register ? 'Student registration' : admin ? 'Admin login' : 'Student login'}>
      {register ? 'Create your student account and verify your email address.' : 'Sign in with your email and password.'}
    </PageTitle>
    <form className={register ? 'form-grid' : 'stack'} onSubmit={submit} aria-busy={busy}>
      {fields.map(([name, label, type, autoComplete]) => <label key={name}>{label}<input name={name} type={type} required
        min={type === 'number' ? 1 : undefined} minLength={register && name === 'password' ? 8 : undefined}
        maxLength={['name', 'college', 'department'].includes(name) ? 200 : undefined}
        autoComplete={autoComplete} disabled={busy}
        {...(name === 'email' ? { value: email, onChange: (event) => setEmail(event.target.value) } : {})} /></label>)}
      {notice && <div className="actions"><p role={notice.error ? 'alert' : 'status'}>{notice.text}</p></div>}
      <div className="actions">
        <button className="button primary" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'} <ArrowRight size={16} /></button>
        {canResend && <button type="button" className="button secondary" disabled={busy} onClick={resend}>Resend verification email</button>}
      </div>
    </form>
    <div className="access-links">
      {register || admin ? <Link to="/login">Student login</Link> : <Link to="/register">Student registration</Link>}
      {!admin && !register && <Link to="/admin/login">Admin login</Link>}
      <Link to="/">Back to overview</Link>
    </div>
  </section></div>
}
