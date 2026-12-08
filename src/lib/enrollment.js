import { useEffect, useState } from 'react'
import { supabase } from './supabase.js'

const pageSize = 500

async function readPages(query, signal) {
  const rows = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query().range(offset, offset + pageSize - 1).abortSignal(signal)
    if (error) throw error
    rows.push(...data)
    if (data.length < pageSize) return rows
  }
}

export function useEnrollmentData(accountId, isAdmin) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    function revalidate() { setVersion((current) => current + 1) }
    window.addEventListener('focus', revalidate)
    return () => window.removeEventListener('focus', revalidate)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])

    const domains = readPages(() => supabase.from('domains').select('id,title,description,icon,color,published_at').order('id'), signal)
    const enrollments = readPages(() => {
      const query = supabase.from('enrollments').select('student_id,domain_id,enrolled_at')
      if (!isAdmin) query.eq('student_id', accountId)
      return query.order('student_id').order('domain_id')
    }, signal)
    const students = isAdmin ? readPages(() => supabase.from('profiles')
      .select('id,name,email,college,department,registration_date,user_roles!inner(role)')
      .eq('user_roles.role', 'student').order('name').order('id'), signal) : []
    // Explicit column grants exclude the code hash. The clear code is returned once by create_invite.
    const invites = isAdmin ? readPages(() => supabase.from('invite_codes')
      .select('id,domain_id,recipient_email,created_at,expires_at,redeemed_at,revoked_at')
      .order('created_at', { ascending: false }).order('id'), signal) : []

    Promise.all([domains, enrollments, students, invites]).then(([domains, enrollments, students, invites]) => {
      if (controller.signal.aborted) return
      setData({ domains, enrollments, students, invites })
      setError('')
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not load domains and enrollment data. Try again.')
    })
    return () => controller.abort()
  }, [accountId, isAdmin, version])

  function refresh() {
    setError('')
    setVersion((current) => current + 1)
  }

  return { data, error, refresh }
}

export async function createInvite(domainId, email) {
  const { data, error } = await supabase.rpc('create_invite', {
    p_domain_id: domainId,
    p_recipient_email: email.trim(),
  }).abortSignal(AbortSignal.timeout(15000))
  if (error?.code === '42501') throw new Error('Administrator access is required to generate an invite.')
  if (error?.message === 'A valid recipient email is required') throw new Error(error.message)
  if (error || typeof data !== 'string') {
    throw new Error('Could not confirm invite creation. Check the invite list before trying again.')
  }
  return data
}

export async function redeemInvite(input) {
  const code = input.trim().toUpperCase()
  if (!/^FX-[A-F0-9]{32}$/.test(code)) throw new Error('Enter a valid Fixton invite code.')
  const { data, error } = await supabase.rpc('redeem_invite', { p_code: code })
    .abortSignal(AbortSignal.timeout(15000))
  if (error?.message === 'A verified email is required') throw new Error('Verify your email before redeeming an invite.')
  if (error?.message === 'Already enrolled in this domain') throw new Error('You are already enrolled in this domain.')
  if (error?.message === 'Invite unavailable') {
    throw new Error('This invite is unavailable. Check that it was sent to your verified email and is still valid.')
  }
  if (error || typeof data !== 'string') throw new Error('Could not confirm redemption. Check your enrollment and try again.')
  return data
}

export function inviteStatus(invite, now) {
  if (invite.redeemed_at) return 'Redeemed'
  if (invite.revoked_at) return 'Revoked'
  return Date.parse(invite.expires_at) > now ? 'Available' : 'Expired'
}
